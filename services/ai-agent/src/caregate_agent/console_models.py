"""Phase 6 staff/recovery contracts. Simulated replies never authorize a booking."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from .contracts import Identifier, PracticeId, WireModel


class RecoveryReply(WireModel):
    contract_version: Literal["0.6.0"]
    event_id: Identifier
    expected_revision: Annotated[int, Field(ge=0)]
    generation_id: Identifier
    reply: Literal["YES", "STOP", "UNKNOWN"]


class EvaluationRecord(WireModel):
    contract_version: Literal["0.6.0"]
    run_id: Identifier
    surgery_id: PracticeId
    fixture_version: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_.-]{1,80}$")]
    runner_version: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_.-]{1,80}$")]
    model_id: Annotated[str, StringConstraints(min_length=1, max_length=160)]
    samples: Annotated[int, Field(ge=1, le=10000)]
    passed: Annotated[int, Field(ge=0, le=10000)]
    clinical_validation: Literal[False]
