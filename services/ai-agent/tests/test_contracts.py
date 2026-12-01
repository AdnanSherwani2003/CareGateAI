import json

import pytest
from pydantic import ValidationError

from caregate_agent.contracts import TurnRequest
from caregate_agent.paths import repository_root

EXAMPLES = json.loads(
    (repository_root() / "packages/contracts/fixtures/turn-validation.json").read_text(
        encoding="utf-8"
    )
)


@pytest.mark.parametrize("payload", EXAMPLES["valid"])
def test_valid_wire_requests(payload: dict[str, object]) -> None:
    TurnRequest.model_validate(payload)


@pytest.mark.parametrize("example", EXAMPLES["invalid"], ids=lambda e: e["name"])
def test_invalid_wire_requests_are_not_repaired(example: dict[str, object]) -> None:
    before = json.dumps(example["payload"], sort_keys=True)
    with pytest.raises(ValidationError):
        TurnRequest.model_validate(example["payload"])
    assert json.dumps(example["payload"], sort_keys=True) == before
