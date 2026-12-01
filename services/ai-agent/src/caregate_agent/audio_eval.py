"""Budget/measurement helpers, independent of cloud speech dependencies."""

import json
import math
import wave
from pathlib import Path


def audio_pcm(path: Path) -> bytes:
    with wave.open(str(path), "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
            raise ValueError("Expected 16 kHz mono PCM16 synthetic input")
        pcm = wav.readframes(wav.getnframes()) + bytes(32000)  # one second endpoint padding
    return pcm + bytes((-len(pcm)) % 640)


def percentiles(values: list[float]) -> dict[str, int | float | None]:
    if any(not math.isfinite(v) or v < 0 for v in values):
        raise ValueError("Invalid timing sample")
    ordered = sorted(values)
    return {
        "n": len(ordered),
        "p50_ms": ordered[math.ceil(len(ordered) * 0.5) - 1] if ordered else None,
        "p95_ms": ordered[math.ceil(len(ordered) * 0.95) - 1] if ordered else None,
    }


class AudioBudget:
    """Persistent reservations count even failed/abandoned attempts; never retry a case."""

    def __init__(self, path: Path, fixture_hash: str) -> None:
        self.path = path
        if path.exists():
            self.data = json.loads(path.read_text(encoding="utf-8"))
            if self.data.get("fixture_sha256") != fixture_hash:
                raise ValueError("Budget belongs to different fixtures; do not reset authorization")
        else:
            self.data = {"fixture_sha256": fixture_hash, "reservations": []}
        rows = self.data.get("reservations")
        if (
            not isinstance(rows, list)
            or len(rows) > 12
            or any(
                not isinstance(r, dict)
                or not isinstance(r.get("id"), str)
                or not isinstance(r.get("seconds"), (int, float))
                or isinstance(r["seconds"], bool)
                or not math.isfinite(r["seconds"])
                or r["seconds"] <= 0
                for r in rows
            )
        ):
            raise ValueError("Invalid audio reservation ledger")
        if len({r["id"] for r in rows}) != len(rows) or sum(r["seconds"] for r in rows) > 300:
            raise ValueError("Invalid audio reservation totals")

    def reserve(self, case_id: str, seconds: float) -> None:
        rows = self.data["reservations"]
        if any(r["id"] == case_id for r in rows):
            raise ValueError("Case already reserved: retries require new user authorization")
        if not math.isfinite(seconds) or seconds <= 0:
            raise ValueError("Invalid input duration")
        if len(rows) >= 12 or sum(r["seconds"] for r in rows) + seconds > 300:
            raise ValueError("Approved 12-case/300-second audio budget exhausted")
        rows.append({"id": case_id, "seconds": seconds})
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # A single harness owns this ledger; refuse parallel runners via its exclusive lock.
        temporary = self.path.with_suffix(".pending")
        temporary.write_text(json.dumps(self.data, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.path)
