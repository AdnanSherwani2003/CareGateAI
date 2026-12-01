import json

import pytest
from pydantic import ValidationError

from caregate_agent.contracts import ConfirmRequest, DraftIntake, StaffLogin, WireModel
from caregate_agent.dialogue_models import DialogueCommit
from caregate_agent.paths import repository_root

EXAMPLES = json.loads(
    (repository_root() / "packages/contracts/fixtures/backend-validation.json").read_text(
        encoding="utf-8"
    )
)
EXAMPLES.extend(
    json.loads(
        (repository_root() / "packages/contracts/fixtures/dialogue-validation.json").read_text(
            encoding="utf-8"
        )
    )
)
MODELS: dict[str, type[WireModel]] = {
    "ConfirmRequest": ConfirmRequest,
    "DraftIntake": DraftIntake,
    "StaffLogin": StaffLogin,
    "DialogueCommit": DialogueCommit,
}
EXAMPLES.extend(
    json.loads(
        (repository_root() / "packages/contracts/fixtures/retrieval-validation.json").read_text(
            encoding="utf-8"
        )
    )
)


@pytest.mark.parametrize("example", EXAMPLES, ids=lambda e: e["name"])
def test_backend_wire_contract(example: dict[str, object]) -> None:
    model = MODELS[str(example["schema"])]
    if example["valid"]:
        model.model_validate(example["payload"])
    else:
        with pytest.raises(ValidationError):
            model.model_validate(example["payload"])
