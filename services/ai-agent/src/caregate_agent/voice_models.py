"""Synthetic voice session/control contracts. Provider secrets never appear on the wire."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from .contracts import CallState, Identifier, PracticeId, WireModel

SecretProof = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")]
RoomName = Annotated[str, StringConstraints(pattern=r"^caregate-[a-f0-9-]{36}$")]
EndReason = Literal[
    "CALLER_ENDED",
    "SESSION_LIMIT",
    "TURN_LIMIT",
    "SILENCE_TIMEOUT",
    "DISCONNECTED",
    "PROCESSING_TIMEOUT",
    "PROVIDER_ERROR",
    "PERSISTENCE_ERROR",
    "SAFETY_STOP",
    "HANDOFF",
    "COMPLETED",
    "STARTUP_FAILED",
]


class VoiceLimits(WireModel):
    session_seconds: Annotated[int, Field(ge=60, le=1800)] = 600
    max_turns: Annotated[int, Field(ge=1, le=100)] = 100
    processing_timeout_seconds: Annotated[int, Field(ge=5, le=60)] = 30
    silence_timeout_seconds: Annotated[int, Field(ge=15, le=300)] = 60
    reconnect_grace_seconds: Annotated[int, Field(ge=0, le=60)] = 15


class VoiceSessionCreate(WireModel):
    contract_version: Literal["0.5.0"]
    session_id: Identifier
    surgery_id: PracticeId
    resume_token: SecretProof
    synthetic_only: Literal[True]
    recovery_consent: bool = False


class VoiceSessionProof(WireModel):
    contract_version: Literal["0.5.0"]
    resume_token: SecretProof


class VoiceSessionEnd(VoiceSessionProof):
    event_id: Identifier


class VoiceWorkerEnd(WireModel):
    contract_version: Literal["0.5.0"]
    event_id: Identifier
    reason: EndReason


class VoiceWorkerClaim(WireModel):
    contract_version: Literal["0.5.0"]
    job_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,100}$")]


class VoiceAck(WireModel):
    session_id: Identifier
    recorded: Literal[True]


class VoiceJoin(WireModel):
    contract_version: Literal["0.5.0"]
    session_id: Identifier
    call_id: Identifier
    surgery_id: PracticeId
    room_name: RoomName
    participant_identity: Annotated[str, StringConstraints(pattern=r"^caller-[a-f0-9-]{36}$")]
    server_url: Annotated[str, StringConstraints(min_length=10, max_length=200)]
    room_token: Annotated[str, StringConstraints(min_length=40, max_length=8000)]
    expires_at: str
    token_expires_at: str
    limits: VoiceLimits


class VoiceContext(WireModel):
    contract_version: Literal["0.5.0"]
    session_id: Identifier
    room_name: RoomName
    participant_identity: str
    expires_at: str
    limits: VoiceLimits
    call: CallState


class VoiceTimings(WireModel):
    stt_ms: Annotated[float, Field(ge=0, le=600000, allow_inf_nan=False)] | None = None
    planning_ms: Annotated[float, Field(ge=0, le=600000, allow_inf_nan=False)] | None = None
    tts_ms: Annotated[float, Field(ge=0, le=600000, allow_inf_nan=False)] | None = None
    first_audio_ready_ms: Annotated[float, Field(ge=0, le=600000, allow_inf_nan=False)] | None = (
        None
    )


class VoiceObservation(WireModel):
    contract_version: Literal["0.5.0"]
    event_id: Identifier
    generation_id: Identifier
    turn_id: Identifier | None
    event_type: Literal[
        "FINAL_TRANSCRIPT", "TURN_RESULT", "INTERRUPTED", "PROVIDER_ERROR", "METRICS"
    ]
    raw_transcript: Annotated[str, StringConstraints(max_length=2000)] | None = None
    normalized_transcript: Annotated[str, StringConstraints(max_length=2000)] | None = None
    timings: VoiceTimings | None = None
    stt_model: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    tts_model: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    worker_version: Literal["0.5.0"]
