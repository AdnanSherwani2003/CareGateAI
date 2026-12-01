"""Bounded, idempotent HTTP adapter for the worker-owned side of the NestJS contract."""

import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from .contracts import (
    CallCreate,
    CallState,
    CheckpointRequest,
    ConfirmAck,
    ConfirmRequest,
    SubmitAck,
    SubmitRequest,
    WireModel,
)
from .dialogue_models import CallDetail, DialogueAck, DialogueCommit


class BackendError(RuntimeError):
    """The operation was not acknowledged. Credentials and payloads are never in this error."""


class BackendClient:
    def __init__(self, origin: str, token: str, timeout: float = 5.0) -> None:
        parsed = urlparse(origin)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.netloc
            or parsed.path not in {"", "/"}
        ):
            raise ValueError("An explicit HTTP(S) API origin is required")
        if not token or not 0 < timeout <= 30:
            raise ValueError("Worker token and bounded timeout are required")
        self.origin, self._token, self.timeout = origin.rstrip("/"), token, timeout

    def _send(
        self,
        method: str,
        path: str,
        body: WireModel | None,
        key: str,
        response_model: type[WireModel],
        correlation: dict[str, str],
    ) -> dict[str, object]:
        # Preserve the operation key and bytes on every attempt, including a lost acknowledgement.
        payload = body.model_dump_json().encode() if body is not None else None
        request = Request(
            self.origin + path,
            data=payload,
            method=method,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self._token}",
                "Idempotency-Key": key,
            },
        )
        for attempt in range(3):
            try:
                with urlopen(request, timeout=self.timeout) as response:
                    raw = response.read(1048577)
                    if len(raw) > 1048576:
                        raise BackendError("Invalid backend acknowledgement")
                    data = response_model.model_validate_json(raw).model_dump()
                    if any(data.get(k) != v for k, v in correlation.items()):
                        raise BackendError("Mismatched backend acknowledgement")
                    return data
            except HTTPError as error:
                status = error.code
                error.close()
                if status not in {429, 502, 503, 504}:
                    raise BackendError(f"Backend rejected operation (HTTP {status})") from None
            except (URLError, TimeoutError, ConnectionError):
                pass
            except (ValueError, UnicodeError):
                raise BackendError("Invalid backend acknowledgement") from None
            if attempt < 2:
                time.sleep(0.1 * (attempt + 1))
        raise BackendError(
            "Backend acknowledgement unavailable; reconcile using the same operation key"
        )

    def create_call(self, body: CallCreate, key: str) -> dict[str, object]:
        return self._send(
            "POST",
            "/api/calls",
            body,
            key,
            CallState,
            {
                "call_id": body.call_id,
                "surgery_id": body.surgery_id,
                "generation_id": body.generation_id,
            },
        )

    def checkpoint(self, call_id: str, body: CheckpointRequest, key: str) -> dict[str, object]:
        return self._send(
            "PUT",
            f"/api/calls/{call_id}/checkpoint",
            body,
            key,
            CallState,
            {"call_id": call_id, "generation_id": body.generation_id},
        )

    def confirm(self, request_id: str, body: ConfirmRequest, key: str) -> dict[str, object]:
        return self._send(
            "POST",
            f"/api/intake-requests/{request_id}/confirm",
            body,
            key,
            ConfirmAck,
            {"request_id": request_id, "generation_id": body.generation_id},
        )

    def submit(self, body: SubmitRequest, key: str) -> dict[str, object]:
        return self._send(
            "POST",
            "/api/intake-requests",
            body,
            key,
            SubmitAck,
            {"request_id": body.request_id, "generation_id": body.generation_id},
        )

    def read_call(self, call_id: str) -> CallDetail:
        data = self._send(
            "GET", f"/api/calls/{call_id}", None, "", CallDetail, {"call_id": call_id}
        )
        return CallDetail.model_validate(data)

    def commit_dialogue(self, call_id: str, body: DialogueCommit, key: str) -> DialogueAck:
        data = self._send(
            "POST",
            f"/api/calls/{call_id}/dialogue",
            body,
            key,
            DialogueAck,
            {"call_id": call_id, "generation_id": body.generation_id},
        )
        return DialogueAck.model_validate(data)

    def claim(self, call_id: str, revision: int, generation: str, key: str) -> dict[str, object]:
        from .contracts import ClaimRequest

        return self._send(
            "POST",
            f"/api/calls/{call_id}/claim",
            ClaimRequest(
                contract_version="0.2.0",
                expected_revision=revision,
                new_generation_id=generation,
            ),
            key,
            CallState,
            {"call_id": call_id, "generation_id": generation},
        )
