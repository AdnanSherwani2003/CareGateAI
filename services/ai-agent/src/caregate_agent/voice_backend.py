"""Strict voice control extension; all requests use existing scoped worker authentication."""

from uuid import uuid4

from .backend import BackendClient
from .voice_models import (
    EndReason,
    VoiceAck,
    VoiceContext,
    VoiceObservation,
    VoiceWorkerClaim,
    VoiceWorkerEnd,
)


class VoiceBackend(BackendClient):
    def voice_claim(self, session_id: str, job_id: str) -> VoiceContext:
        data = self._send(
            "POST",
            f"/api/voice/worker/{session_id}/claim",
            VoiceWorkerClaim(contract_version="0.5.0", job_id=job_id),
            "",
            VoiceContext,
            {"session_id": session_id},
        )
        return VoiceContext.model_validate(data)

    def voice_observe(self, session_id: str, body: VoiceObservation) -> None:
        self._send(
            "POST",
            f"/api/voice/worker/{session_id}/observations",
            body,
            body.event_id,
            VoiceAck,
            {"session_id": session_id},
        )

    def voice_end(self, session_id: str, reason: EndReason) -> None:
        body = VoiceWorkerEnd(contract_version="0.5.0", event_id=str(uuid4()), reason=reason)
        self._send(
            "POST",
            f"/api/voice/worker/{session_id}/end",
            body,
            body.event_id,
            VoiceAck,
            {"session_id": session_id},
        )
