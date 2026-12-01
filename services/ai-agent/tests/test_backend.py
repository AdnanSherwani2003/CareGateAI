import io
import json
from email.message import Message
from unittest.mock import patch
from urllib.error import HTTPError, URLError

import pytest

from caregate_agent.backend import BackendClient, BackendError
from caregate_agent.contracts import CallCreate


def example() -> CallCreate:
    return CallCreate(
        contract_version="0.2.0",
        surgery_id="clinic_001",
        call_id="00000000-0000-0000-0000-000000000001",
        generation_id="00000000-0000-0000-0000-000000000002",
        synthetic_only=True,
    )


def test_retries_keep_identical_payload_and_idempotency_key() -> None:
    acknowledgement = {
        "call_id": example().call_id,
        "generation_id": example().generation_id,
        "surgery_id": "clinic_001",
        "revision": 0,
        "status": "ACTIVE",
        "escalation_locked": False,
        "recovery_consent": False,
    }
    with (
        patch(
            "caregate_agent.backend.urlopen",
            side_effect=[URLError("lost"), io.BytesIO(json.dumps(acknowledgement).encode())],
        ) as send,
        patch("caregate_agent.backend.time.sleep"),
    ):
        result = BackendClient("http://127.0.0.1:3001", "demo-token").create_call(
            example(), "same-key"
        )
    assert result == acknowledgement
    first, second = send.call_args_list
    assert first.args[0].data == second.args[0].data
    assert first.args[0].get_header("Idempotency-key") == "same-key"
    assert second.args[0].get_header("Idempotency-key") == "same-key"


def test_conflicts_are_not_retried_or_exposed_as_success() -> None:
    error = HTTPError("http://local", 409, "sensitive content", Message(), io.BytesIO(b"sensitive"))
    with patch("caregate_agent.backend.urlopen", side_effect=error) as send:
        with pytest.raises(BackendError, match="HTTP 409") as caught:
            BackendClient("http://127.0.0.1:3001", "secret-token").create_call(example(), "key")
    assert send.call_count == 1
    assert "secret-token" not in str(caught.value)
    assert "sensitive" not in str(caught.value)


def test_transient_failure_is_bounded() -> None:
    with (
        patch("caregate_agent.backend.urlopen", side_effect=URLError("secret")) as send,
        patch("caregate_agent.backend.time.sleep"),
    ):
        with pytest.raises(BackendError, match="same operation key"):
            BackendClient("http://127.0.0.1:3001", "token").create_call(example(), "key")
    assert send.call_count == 3


@pytest.mark.parametrize("payload", [b"not-json", b"{}", b"[]", b'{"booked":true}'])
def test_malformed_acknowledgement_is_not_a_commit_claim(payload: bytes) -> None:
    with patch("caregate_agent.backend.urlopen", return_value=io.BytesIO(payload)):
        with pytest.raises(BackendError, match="Invalid backend acknowledgement"):
            BackendClient("http://127.0.0.1:3001", "token").create_call(example(), "key")
