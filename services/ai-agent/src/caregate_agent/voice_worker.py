"""Explicit local LiveKit worker. Deepgram speech surrounds the validated text engine."""

import asyncio
import json
import logging
import os
import time
from collections.abc import AsyncGenerator, AsyncIterable, Callable, Coroutine
from datetime import datetime
from uuid import uuid4

from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    JobContext,
    JobExecutorType,
    ModelSettings,
    cli,
    llm,
    room_io,
)
from livekit.agents.voice.events import (
    ErrorEvent,
    UserInputTranscribedEvent,
    UserStateChangedEvent,
)
from livekit.plugins import deepgram, silero

from .assets import load_practices
from .conversation import ContextualProvider, runtime_provider
from .dialogue import DialogueEngine
from .dialogue_models import DialogueReply
from .dialogue_store import BackendDialogueStore
from .hybrid import runtime_catalog
from .paths import repository_root
from .patient_tools import BackendPatientTools
from .templates import render
from .voice_backend import VoiceBackend
from .voice_config import VoiceConfig, load_local_env
from .voice_models import EndReason, VoiceObservation, VoiceTimings
from .voice_runtime import VoiceCoordinator

load_local_env(repository_root() / ".env")
# Native local demo uses one process with bounded sessions; no cloud worker required.
server = AgentServer(
    job_executor_type=JobExecutorType.THREAD,
    num_idle_processes=0,
    host="127.0.0.1",
    port=8081,
    log_level="WARN",
)


class ReceptionAgent(Agent):
    def __init__(
        self,
        coordinator: VoiceCoordinator,
        tasks: set[asyncio.Task[None]],
        audio_ready: Callable[[str, float, float | None], Coroutine[object, object, None]],
    ) -> None:
        super().__init__(instructions="Synthetic administrative exercise", llm=None)
        self.coordinator, self.tasks = coordinator, tasks
        self.audio_ready = audio_ready

    async def on_user_turn_completed(
        self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage
    ) -> None:
        # No LLM and no speculative response. Run after this hook returns so manual speech is
        # scheduled independently of the SDK's automatic reply path (which is disabled).
        task = asyncio.create_task(
            self.coordinator.handle(
                new_message.id,
                new_message.text_content or "",
                stt_ms=new_message.metrics["transcription_delay"] * 1000
                if "transcription_delay" in new_message.metrics
                else None,
                speech_end_at=new_message.metrics.get("stopped_speaking_at"),
            )
        )
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def tts_node(
        self, text: AsyncIterable[str], model_settings: ModelSettings
    ) -> AsyncGenerator[rtc.AudioFrame]:
        turn_id, epoch = self.coordinator.current_turn_id, self.coordinator.epoch
        start = time.monotonic()
        first = True
        async for frame in Agent.default.tts_node(self, text, model_settings):
            if (
                first
                and turn_id
                and epoch == self.coordinator.epoch
                and not self.coordinator.closed
            ):
                ended_at = self.coordinator.input_metrics[turn_id][1]
                first_audio = (time.time() - ended_at) * 1000 if ended_at else None
                if first_audio is not None and not 0 <= first_audio <= 600000:
                    first_audio = None
                task = asyncio.create_task(
                    self.audio_ready(turn_id, (time.monotonic() - start) * 1000, first_audio)
                )
                self.tasks.add(task)
                task.add_done_callback(self.tasks.discard)
            first = False
            yield frame


@server.rtc_session(agent_name="caregate-synthetic")
async def entrypoint(ctx: JobContext) -> None:
    config = VoiceConfig.from_environment()
    metadata = json.loads(ctx.job.metadata)
    if not isinstance(metadata, dict) or set(metadata) != {"session_id", "surgery_id"}:
        raise ValueError("Invalid trusted voice dispatch")
    session_id, surgery_id = metadata["session_id"], metadata["surgery_id"]
    if surgery_id not in {"clinic_001", "clinic_002", "clinic_003"}:
        raise ValueError("Unknown synthetic practice")
    # Public local-only credentials are never used for a remote API deployment.
    token = os.environ.get(f"CAREGATE_WORKER_TOKEN_{surgery_id.upper()}", "")
    if not token and config.api_origin in {"http://127.0.0.1:3001", "http://api:3001"}:
        token = f"caregate-worker-{surgery_id}-local-demo-only"
    client = VoiceBackend(config.api_origin, token)
    context = await asyncio.to_thread(client.voice_claim, session_id, ctx.job.id)
    if context.room_name != ctx.room.name or context.call.surgery_id != surgery_id:
        raise ValueError("Voice dispatch context mismatch")
    store = BackendDialogueStore(client, context.call.call_id)
    catalog = await asyncio.to_thread(
        runtime_catalog, repository_root() / "knowledge-base/index", load_practices()
    )
    provider = runtime_provider()
    engine = await asyncio.to_thread(
        DialogueEngine,
        store,
        provider=provider,
        catalog=catalog,
        patient_tools=BackendPatientTools(client)
        if isinstance(provider, ContextualProvider)
        else None,
    )
    session: AgentSession[None] = AgentSession(
        stt=deepgram.STT(
            model=config.stt_model,
            language="en-US",
            endpointing_ms=700,
            interim_results=True,
            smart_format=False,
            mip_opt_out=True,
        ),
        tts=deepgram.TTS(model=config.tts_model, mip_opt_out=True),
        vad=await asyncio.to_thread(silero.VAD.load),
        turn_handling={
            "turn_detection": "vad",
            "endpointing": {"min_delay": 0.7, "max_delay": 1.5},
            "preemptive_generation": {"enabled": False},
            "interruption": {
                "enabled": True,
                "mode": "vad",
                "min_duration": 0.3,
                "resume_false_interruption": False,
            },
        },
        user_away_timeout=None,
        aec_warmup_duration=0,
    )
    tasks: set[asyncio.Task[None]] = set()
    packet_sequence = 0

    async def publish(data: dict[str, object]) -> None:
        nonlocal packet_sequence
        packet_sequence += 1
        await ctx.room.local_participant.publish_data(
            json.dumps(
                {
                    "contract_version": "0.5.0",
                    "session_id": session_id,
                    "packet_sequence": packet_sequence,
                    **data,
                }
            ).encode(),
            reliable=True,
            topic="caregate.voice",
            destination_identities=[context.participant_identity],
        )

    async def speak(text: str) -> None:
        handle = session.say(text, allow_interruptions=True)
        await handle

    async def finish(reason: EndReason) -> None:
        try:
            await publish({"type": "ended", "reason": reason})
            await asyncio.to_thread(client.voice_end, session_id, reason)
        finally:
            session.shutdown(drain=False)

    async def observe(
        turn_id: str, raw: str, normalized: str, reply: DialogueReply | None, elapsed: float
    ) -> None:
        await asyncio.to_thread(
            client.voice_observe,
            session_id,
            VoiceObservation(
                contract_version="0.5.0",
                event_id=str(uuid4()),
                generation_id=engine.session.call.generation_id,
                turn_id=turn_id,
                event_type="TURN_RESULT" if reply else "FINAL_TRANSCRIPT",
                raw_transcript=raw if reply is None else None,
                normalized_transcript=normalized if reply is None else None,
                timings=VoiceTimings(
                    planning_ms=elapsed, stt_ms=coordinator.input_metrics[turn_id][0]
                )
                if reply
                else None,
                stt_model=config.stt_model,
                tts_model=config.tts_model,
                worker_version="0.5.0",
            ),
        )

    coordinator = VoiceCoordinator(engine, context.limits, publish, speak, finish, observe)
    disconnected_at: float | None = None

    def schedule(coro: Coroutine[object, object, None]) -> None:
        task = asyncio.create_task(coro)
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    async def audio_ready(turn: str, tts_ms: float, first_audio_ms: float | None) -> None:
        body = VoiceObservation(
            contract_version="0.5.0",
            event_id=str(uuid4()),
            generation_id=engine.session.call.generation_id,
            turn_id=turn,
            event_type="METRICS",
            timings=VoiceTimings(tts_ms=tts_ms, first_audio_ready_ms=first_audio_ms),
            stt_model=config.stt_model,
            tts_model=config.tts_model,
            worker_version="0.5.0",
        )
        try:
            await asyncio.to_thread(client.voice_observe, session_id, body)
        except Exception:
            await coordinator.close("PERSISTENCE_ERROR")

    @session.on("user_input_transcribed")
    def transcript(ev: UserInputTranscribedEvent) -> None:
        if not coordinator.closed and not ev.is_final:
            schedule(publish({"type": "partial", "text": ev.transcript[:2000]}))

    @session.on("user_state_changed")
    def state(ev: UserStateChangedEvent) -> None:
        if ev.new_state == "speaking":
            coordinator.interrupt()
            if coordinator.busy:
                session.interrupt(force=True)
                schedule(publish({"type": "interrupted"}))
        elif ev.old_state == "speaking":
            coordinator.last_activity = time.monotonic()

    @session.on("error")
    def error(ev: ErrorEvent) -> None:
        if not getattr(ev.error, "recoverable", False):
            schedule(coordinator.close("PROVIDER_ERROR"))

    @ctx.room.on("participant_disconnected")
    def disconnected(participant: rtc.RemoteParticipant) -> None:
        nonlocal disconnected_at
        if participant.identity == context.participant_identity:
            disconnected_at = time.monotonic()
            coordinator.interrupt()
            session.interrupt(force=True)

    @ctx.room.on("participant_connected")
    def reconnected(participant: rtc.RemoteParticipant) -> None:
        nonlocal disconnected_at
        if participant.identity == context.participant_identity:
            disconnected_at = None

    async def watchdog() -> None:
        deadline = datetime.fromisoformat(context.expires_at.replace("Z", "+00:00")).timestamp()
        while not coordinator.closed:
            now = time.monotonic()
            if time.time() >= deadline:
                await coordinator.close("SESSION_LIMIT")
            elif (
                disconnected_at is not None
                and now - disconnected_at >= context.limits.reconnect_grace_seconds
            ):
                await coordinator.close("DISCONNECTED")
            elif (
                not coordinator.busy
                and session.user_state != "speaking"
                and now - coordinator.last_activity >= context.limits.silence_timeout_seconds
            ):
                await coordinator.close("SILENCE_TIMEOUT")
            await asyncio.sleep(0.25)

    async def shutdown() -> None:
        if not coordinator.closed:
            try:
                await coordinator.close("DISCONNECTED")
            except Exception:
                pass  # API expiry reconciles a shutdown during a backend outage.
        for task in list(tasks):
            task.cancel()

    ctx.add_shutdown_callback(shutdown)
    await ctx.connect()
    await asyncio.wait_for(
        ctx.wait_for_participant(identity=context.participant_identity), timeout=30
    )
    await session.start(
        agent=ReceptionAgent(coordinator, tasks, audio_ready),
        room=ctx.room,
        record=False,
        room_options=room_io.RoomOptions(
            participant_identity=context.participant_identity,
            text_input=False,
            text_output=False,
            close_on_disconnect=False,
        ),
    )
    schedule(watchdog())
    await publish({"type": "ready"})
    coordinator.busy = True
    try:
        await speak(render("welcome"))
    finally:
        coordinator.busy = False
        coordinator.last_activity = time.monotonic()


def main() -> None:
    VoiceConfig.from_environment()
    runtime_provider()  # Validate an enabled LLM configuration before registering for jobs.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    cli.run_app(server)


if __name__ == "__main__":
    main()
