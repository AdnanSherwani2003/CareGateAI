"""Explicit provider opt-in and approved synthetic limits. No environment values are logged."""

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from .voice_models import VoiceLimits


def load_local_env(path: Path) -> None:
    """Load simple KEY=value local settings without shell expansion or overriding the process."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        key, value = key.strip(), value.strip()
        if not key.replace("_", "").isalnum() or key[0].isdigit():
            raise ValueError("Invalid environment setting name")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        os.environ.setdefault(key, value)


def configured_limits() -> VoiceLimits:
    names = {
        "session_seconds": "MAX_SESSION_SECONDS",
        "max_turns": "MAX_TURNS",
        "processing_timeout_seconds": "PROCESSING_TIMEOUT_SECONDS",
        "silence_timeout_seconds": "SILENCE_TIMEOUT_SECONDS",
        "reconnect_grace_seconds": "RECONNECT_GRACE_SECONDS",
    }
    defaults = VoiceLimits().model_dump()
    values = {
        key: int(os.environ.get("CAREGATE_VOICE_" + suffix, str(defaults[key])))
        for key, suffix in names.items()
    }
    return VoiceLimits.model_validate(values)


@dataclass(frozen=True)
class VoiceConfig:
    livekit_url: str
    api_origin: str
    stt_model: str
    tts_model: str
    limits: VoiceLimits

    @classmethod
    def from_environment(cls, *, require_provider: bool = True) -> "VoiceConfig":
        if os.environ.get("CAREGATE_VOICE_ENABLED") != "true":
            raise ValueError("Voice is disabled; finish provider setup before enabling it")
        if require_provider and (
            not os.environ.get("DEEPGRAM_API_KEY")
            or os.environ.get("CAREGATE_DEEPGRAM_FREE_CREDITS_CONFIRMED") != "true"
        ):
            raise ValueError("Deepgram key and explicit free-credit confirmation are required")
        if not os.environ.get("LIVEKIT_API_KEY") or not os.environ.get("LIVEKIT_API_SECRET"):
            raise ValueError("LiveKit server credentials are required")
        url = os.environ.get("LIVEKIT_URL", "ws://127.0.0.1:7880")
        origin = os.environ.get("CAREGATE_API_ORIGIN", "http://127.0.0.1:3001")
        for value, schemes in ((url, {"ws", "wss"}), (origin, {"http", "https"})):
            parsed = urlparse(value)
            if (
                parsed.scheme not in schemes
                or not parsed.hostname
                or parsed.username
                or parsed.password
                or parsed.query
                or parsed.fragment
                or parsed.path not in {"", "/"}
            ):
                raise ValueError("Invalid explicit service URL")
        return cls(
            url,
            origin,
            os.environ.get("CAREGATE_STT_MODEL", "nova-3"),
            os.environ.get("CAREGATE_TTS_MODEL", "aura-2-andromeda-en"),
            configured_limits(),
        )
