"""Provider interfaces and exact-match scripted mocks. No inference or speech is performed."""

from dataclasses import dataclass
from typing import Literal, Protocol

from .contracts import MockScenario, TurnRequest, TurnResponse


class STTProvider(Protocol):
    def transcribe(self, audio: bytes) -> str: ...


class LLMProvider(Protocol):
    def complete(self, request: TurnRequest) -> TurnResponse: ...


@dataclass(frozen=True)
class SpeechArtifact:
    payload: bytes
    media_type: Literal["application/x-caregate-mock-text"] = "application/x-caregate-mock-text"


class TTSProvider(Protocol):
    def synthesize(self, text: str) -> SpeechArtifact: ...


class MockSTT:
    def transcribe(self, audio: bytes) -> str:
        # Mock input is UTF-8 text, explicitly not a WAV/PCM audio decoder.
        text = audio.decode("utf-8")
        if not text.strip():
            raise ValueError("Mock input must contain text")
        return text


class MockLLM:
    def __init__(self, scenarios: list[MockScenario]) -> None:
        self._routes = {(s.input.surgery_id, s.input.transcript): s.expected for s in scenarios}

    def complete(self, request: TurnRequest) -> TurnResponse:
        response = self._routes.get((request.surgery_id, request.transcript))
        identity = request.model_dump(include={"call_id", "turn_id", "generation_id", "surgery_id"})
        if response is not None:
            return TurnResponse.model_validate({**response.model_dump(), **identity})
        return TurnResponse(
            contract_version="0.1.0",
            **identity,
            action="STAFF_REVIEW",
            intent="UNKNOWN",
            response_text=(
                "This scripted demo has no configured response. No request was submitted."
            ),
            evidence=[],
        )


class MockTTS:
    def synthesize(self, text: str) -> SpeechArtifact:
        if not text.strip():
            raise ValueError("Cannot synthesize empty mock output")
        return SpeechArtifact(payload=text.encode("utf-8"))
