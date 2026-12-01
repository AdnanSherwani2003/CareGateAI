"""Provider-independent voice turn coordination, tested without paid speech calls."""

import asyncio
import re
import time
import unicodedata
from collections.abc import Awaitable, Callable
from uuid import uuid4

from .backend import BackendError
from .dialogue import DialogueEngine
from .dialogue_models import DialogueReply, DialogueTurn
from .safety import SyntheticSafetyController
from .voice_models import EndReason, VoiceLimits


def normalize_transcript(raw: str) -> str:
    """Conservative ASR punctuation/case repair; never infer a confirmation or missing ID."""
    text = " ".join(unicodedata.normalize("NFKC", raw).replace("’", "'").split())
    # Evaluate the original text first; speech normalization must never hide a stop trigger.
    if (
        SyntheticSafetyController()
        .evaluate(
            DialogueTurn(
                turn_id=str(uuid4()),
                sequence=1,
                transcript=text,
            )
        )
        .route
        != "ROUTINE"
    ):
        return text
    text = text.rstrip(".!?")
    # An explicit patient ID with individually spoken digits is unambiguous. Never guess
    # number groups ("a thousand") or repair an ID without the demo prefix.
    digits = {
        "zero": "0",
        "oh": "0",
        "one": "1",
        "two": "2",
        "three": "3",
        "four": "4",
        "five": "5",
        "six": "6",
        "seven": "7",
        "eight": "8",
        "nine": "9",
    }
    symbol = r"(?:[0-9]|" + "|".join(digits) + r")"
    patient_id = re.fullmatch(
        r"(?:(?:my )?patient(?: id)?(?: is)?\s+)?demo\s*[-–]?\s*p\s+"
        + rf"({symbol}(?:\s+{symbol}){{3,7}})",
        text,
        re.I,
    )
    if patient_id:
        text = "DEMO-P" + "".join(digits.get(v, v) for v in patient_id[1].lower().split())
    text = re.sub(
        r"\bdemo\s*[-–]?\s*([pca]\s*\d{4,8})\b",
        lambda m: "DEMO-" + re.sub(r"\s+", "", m[1]).upper(),
        text,
        flags=re.I,
    )
    text = re.sub(r"\bdemo\s+([a-z])", lambda m: "Demo " + m[1].upper(), text, flags=re.I)
    text = re.sub(
        r"\bdemo\s*[-–]\s*([a-z0-9]{4,24})\b", lambda m: "DEMO-" + m[1].upper(), text, flags=re.I
    )
    # Spoken IDs must use an explicit demo prefix and four or more individually spelled symbols.
    match = re.fullmatch(
        r"(?:(?:my )?callback(?: id)?(?: is)?\s+)?demo\s+([a-z0-9](?:\s+[a-z0-9]){3,23})",
        text,
        re.I,
    )
    if match:
        text = "DEMO-" + "".join(match[1].split()).upper()
    return text


class VoiceCoordinator:
    """Serialize durable turns; interruption fences playback, never rolls back confirmed work."""

    def __init__(
        self,
        engine: DialogueEngine,
        limits: VoiceLimits,
        publish: Callable[[dict[str, object]], Awaitable[None]],
        speak: Callable[[str], Awaitable[None]],
        finish: Callable[[EndReason], Awaitable[None]],
        observe: Callable[[str, str, str, DialogueReply | None, float], Awaitable[None]],
    ) -> None:
        self.engine, self.limits = engine, limits
        self.publish, self.speak, self.finish, self.observe = publish, speak, finish, observe
        self.epoch, self.closed, self.busy = 0, False, False
        self.seen: set[str] = set()
        self.lock = asyncio.Lock()
        self.last_activity = time.monotonic()
        self.speaking = False
        self.current_turn_id: str | None = None
        self.input_metrics: dict[str, tuple[float | None, float | None]] = {}

    def interrupt(self) -> None:
        self.epoch += 1
        self.last_activity = time.monotonic()

    async def close(self, reason: EndReason) -> None:
        if self.closed:
            return
        self.closed = True
        self.epoch += 1
        await self.finish(reason)

    async def handle(
        self,
        item_id: str,
        raw: str,
        language: str = "en",
        stt_ms: float | None = None,
        speech_end_at: float | None = None,
    ) -> None:
        if self.closed or item_id in self.seen or not raw.strip():
            return
        if len(raw) > 2000:
            await self.close("TURN_LIMIT")
            return
        self.seen.add(item_id)
        epoch = self.epoch
        async with self.lock:
            if self.closed or epoch != self.epoch:
                return
            if self.engine.session.sequence >= self.limits.max_turns:
                await self.close("TURN_LIMIT")
                return
            self.busy = True
            self.last_activity = time.monotonic()
            turn_id = str(uuid4())
            self.input_metrics[turn_id] = (stt_ms, speech_end_at)
            normalized = normalize_transcript(raw)
            start = time.monotonic()
            try:
                async with asyncio.timeout(self.limits.processing_timeout_seconds):
                    await self.observe(turn_id, raw, normalized, None, 0)
                    await self.publish({"type": "final", "turn_id": turn_id, "text": raw})
                    # Shield the transaction; cancelled/expired voice tasks cannot speak its result.
                    # A confirmed durable submission remains authoritative after reload.
                    work = asyncio.create_task(
                        asyncio.to_thread(
                            self.engine.handle,
                            DialogueTurn(
                                turn_id=turn_id,
                                sequence=self.engine.session.sequence + 1,
                                transcript=normalized,
                                language=language,
                            ),
                        )
                    )
                    work.add_done_callback(
                        lambda task: task.exception() if not task.cancelled() else None
                    )
                    reply = await asyncio.shield(work)
                    elapsed = (time.monotonic() - start) * 1000
                    if self.closed or epoch != self.epoch:
                        return
                    await self.observe(turn_id, raw, normalized, reply, elapsed)
                    if self.closed or epoch != self.epoch:
                        return
                    if reply.state == "ERROR":
                        await self.close("PERSISTENCE_ERROR")
                        return
                    await self.publish(
                        {
                            "type": "reply",
                            "turn_id": turn_id,
                            "reply": reply.model_dump(),
                            "planning_ms": elapsed,
                        }
                    )
                    if self.closed or epoch != self.epoch:
                        return
                self.speaking = True
                self.current_turn_id = turn_id
                await self.speak(reply.response_text)
                terminal: dict[str, EndReason] = {
                    "ESCALATED": "SAFETY_STOP",
                    "HANDOFF": "HANDOFF",
                    "COMPLETE": "COMPLETED",
                }
                if reply.state in terminal:
                    await self.close(terminal[reply.state])
            except TimeoutError:
                await self.close("PROCESSING_TIMEOUT")
            except BackendError:
                await self.close("PERSISTENCE_ERROR")
            except asyncio.CancelledError:
                raise
            except Exception:
                await self.close("PROVIDER_ERROR")
            finally:
                self.busy = self.speaking = False
                self.last_activity = time.monotonic()
