"""Canonical wire models; JSON Schema is exported for non-coercing TypeScript validation.

Clinical routing rules and final per-intent intake requirements remain open decisions.
These contracts describe a scripted turn, not a booking or clinical assessment.
"""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

CONTRACT_VERSION = "0.1.0"
ContractVersion = Literal["0.1.0"]
PracticeId = Annotated[str, StringConstraints(pattern=r"^clinic_[0-9]{3}$")]
Identifier = Annotated[
    str,
    StringConstraints(pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"),
]
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_-]{0,79}$")]
ShortText = Annotated[str, StringConstraints(min_length=1, max_length=160)]
Intent = Literal[
    "OPENING_HOURS", "APPOINTMENT", "BLOOD_TEST", "REPEAT_PRESCRIPTION", "CANCELLATION", "UNKNOWN"
]
Action = Literal["ANSWER", "REQUEST_DETAILS", "STAFF_REVIEW", "ESCALATE"]


class WireModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Practice(WireModel):
    surgery_id: PracticeId
    slug: Slug
    name: ShortText
    synthetic_only: Literal[True]


class Evidence(WireModel):
    surgery_id: PracticeId
    document_id: Slug
    version: Annotated[str, StringConstraints(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+$")]
    section_id: Slug


class TurnRequest(WireModel):
    contract_version: ContractVersion
    call_id: Identifier
    turn_id: Identifier
    generation_id: Identifier
    surgery_id: PracticeId
    sequence: Annotated[int, Field(ge=1)]
    transcript: Annotated[str, StringConstraints(min_length=1, max_length=2000, pattern=r"\S")]


class TurnResponse(WireModel):
    contract_version: ContractVersion
    call_id: Identifier
    turn_id: Identifier
    generation_id: Identifier
    surgery_id: PracticeId
    action: Action
    intent: Intent
    response_text: Annotated[str, StringConstraints(min_length=1, max_length=1000)]
    evidence: Annotated[list[Evidence], Field(max_length=5)]


class PolicySection(WireModel):
    section_id: Slug
    title: ShortText
    text: Annotated[str, StringConstraints(min_length=1, max_length=4000)]


class Handbook(WireModel):
    contract_version: ContractVersion
    surgery_id: PracticeId
    document_id: Slug
    version: Annotated[str, StringConstraints(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+$")]
    synthetic_only: Literal[True]
    sections: Annotated[list[PolicySection], Field(min_length=1, max_length=100)]


class MockScenario(WireModel):
    fixture_version: Literal["0.1.0"]
    scenario_id: Slug
    category: Literal["routine", "unsupported", "injection", "scripted_escalation"]
    input: TurnRequest
    expected: TurnResponse


# Phase 2 administrative API; this does not change the existing mock turn contract.
BackendVersion = Literal["0.2.0"]
Revision = Annotated[int, Field(ge=0, le=2147483646)]


class StaffLogin(WireModel):
    email: Annotated[str, StringConstraints(min_length=3, max_length=190)]
    password: Annotated[str, StringConstraints(min_length=1, max_length=128)]


class CallCreate(WireModel):
    contract_version: BackendVersion
    surgery_id: PracticeId
    call_id: Identifier
    generation_id: Identifier
    synthetic_only: Literal[True]


class DraftFields(WireModel):
    patient_name: (
        Annotated[
            str, StringConstraints(min_length=6, max_length=80, pattern=r"^Demo [A-Za-z .'-]+$")
        ]
        | None
    )
    callback_id: (
        Annotated[
            str, StringConstraints(min_length=9, max_length=29, pattern=r"^DEMO-[A-Z0-9]{4,24}$")
        ]
        | None
    )
    preferred_day: Annotated[str, StringConstraints(min_length=1, max_length=40)] | None


class PatientFields(DraftFields):
    date_of_birth: Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$")] | None = None
    patient_id: Annotated[str, StringConstraints(pattern=r"^DEMO-P[A-Z0-9]{4,24}$")] | None = None
    preferred_date: Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$")] | None = None
    preferred_time: (
        Annotated[str, StringConstraints(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")] | None
    ) = None
    reason: Annotated[str, StringConstraints(min_length=1, max_length=160)] | None = None
    additional_info: Annotated[str, StringConstraints(min_length=1, max_length=300)] | None = None
    prescription_id: (
        Annotated[str, StringConstraints(pattern=r"^DEMO-RX[A-Z0-9]{4,24}$")] | None
    ) = None
    appointment_id: Annotated[str, StringConstraints(pattern=r"^DEMO-A[A-Z0-9]{4,24}$")] | None = (
        None
    )


class DraftIntake(WireModel):
    request_id: Identifier
    intent: Literal["APPOINTMENT", "BLOOD_TEST", "REPEAT_PRESCRIPTION", "CANCELLATION"]
    fields: DraftFields | PatientFields


class RevisionCommand(WireModel):
    contract_version: BackendVersion
    generation_id: Identifier
    expected_revision: Revision


class CheckpointRequest(RevisionCommand):
    status: Literal["ACTIVE", "DROPPED", "ENDED"]
    escalation_locked: bool
    recovery_consent: bool
    requests: Annotated[list[DraftIntake], Field(max_length=8)]


class ConfirmRequest(RevisionCommand):
    caller_confirmed: Literal[True]


class SubmitRequest(RevisionCommand):
    request_id: Identifier


class ReviewRequest(RevisionCommand):
    reviewed: Literal[True]


class ClaimRequest(WireModel):
    contract_version: BackendVersion
    expected_revision: Revision
    new_generation_id: Identifier


class CallEventRequest(WireModel):
    contract_version: BackendVersion
    generation_id: Identifier
    event_id: Identifier
    event_type: Literal["TURN_RECEIVED", "GENERATION_CANCELLED"]
    sequence: Annotated[int, Field(ge=1, le=2147483646)]
    transcript: (
        Annotated[str, StringConstraints(min_length=1, max_length=2000, pattern=r"\S")] | None
    )


class CallState(WireModel):
    call_id: Identifier
    surgery_id: PracticeId
    revision: Revision
    generation_id: Identifier
    status: Literal["ACTIVE", "DROPPED", "ENDED"]
    escalation_locked: bool
    recovery_consent: bool


class ConfirmAck(CallState):
    request_id: Identifier
    request_status: Literal["CONFIRMED"]


class SubmitAck(CallState):
    request_id: Identifier
    request_status: Literal["SUBMITTED"]
    booked: Literal[False]
