"""Versioned, synthetic-only text dialogue contracts. No clinical instructions are defined here."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from .contracts import (
    DraftFields,
    DraftIntake,
    Identifier,
    PatientFields,
    PracticeId,
    Revision,
    WireModel,
)
from .conversation_models import ConversationMemory
from .patient_models import PatientContext
from .retrieval_models import PolicyEvidence, PolicyPin, RetrievalTrace

AdminIntent = Literal["APPOINTMENT", "BLOOD_TEST", "REPEAT_PRESCRIPTION", "CANCELLATION"]
DialogueState = Literal[
    "READY",
    "COLLECTING_NAME",
    "COLLECTING_CALLBACK",
    "COLLECTING_DOB",
    "COLLECTING_PATIENT_ID",
    "COLLECTING_DATE",
    "COLLECTING_TIME",
    "CHOOSING_HISTORY",
    "AWAITING_PATIENT_CONSENT",
    "AWAITING_CONFIRMATION",
    "CORRECTING",
    "OFFERING_HANDOFF",
    "HANDOFF",
    "COMPLETE",
    "ESCALATED",
    "ERROR",
]
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$", min_length=64, max_length=64)]


class DialogueTurn(WireModel):
    turn_id: Identifier
    sequence: Annotated[int, Field(ge=1, le=100)]
    transcript: Annotated[str, StringConstraints(max_length=2000)]
    language: Annotated[str, StringConstraints(min_length=2, max_length=16)] = "en"
    stt_ok: bool = True


class IntentProposal(WireModel):
    intents: Annotated[list[AdminIntent], Field(max_length=4)]
    fields: DraftFields | PatientFields
    clear_fields: Annotated[
        list[
            Literal[
                "patient_name",
                "callback_id",
                "preferred_day",
                "date_of_birth",
                "patient_id",
                "preferred_date",
                "preferred_time",
                "reason",
                "additional_info",
                "prescription_id",
                "appointment_id",
            ]
        ],
        Field(max_length=11),
    ]
    query: Literal["ADMIN", "POLICY", "UNKNOWN"]


class DialogueTrace(WireModel):
    safety_version: Literal["synthetic-rules-0.3.0"]
    prompt_version: Literal[
        "admin-proposal-0.3.0",
        "admin-proposal-0.4.0",
        "conversation-plan-0.8.0",
        "patient-plan-0.9.0",
    ]
    validator_version: Literal[
        "template-guard-0.3.0",
        "template-guard-0.4.0",
        "template-guard-0.8.0",
        "template-guard-0.9.0",
    ]
    provider_id: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    provider_called: bool
    safety_route: Literal["ROUTINE", "EMERGENCY", "URGENT", "UNCERTAIN", "ADVICE", "INJECTION"]
    rule_ids: Annotated[list[str], Field(max_length=20)]


class DialogueReply(WireModel):
    contract_version: Literal["0.3.0", "0.4.0", "0.8.0", "0.9.0"]
    call_id: Identifier
    turn_id: Identifier
    sequence: Annotated[int, Field(ge=1)]
    state: DialogueState
    action: Literal[
        "ASK",
        "CONFIRM",
        "RECORDED",
        "ANSWER",
        "OFFER_HANDOFF",
        "HANDOFF",
        "STOP",
        "COMPLETE",
        "ERROR",
    ]
    template_id: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    response_text: Annotated[str, StringConstraints(min_length=1, max_length=1600)]
    durable: bool
    trace: DialogueTrace
    evidence: Annotated[list[PolicyEvidence], Field(max_length=3)] = Field(default_factory=list)
    retrieval: RetrievalTrace | None = None


class DialogueSnapshot(WireModel):
    schema_version: Literal["0.3.0", "0.4.0", "0.8.0", "0.9.0"]
    state: DialogueState
    queue: Annotated[list[Identifier], Field(max_length=8)]
    active_request_id: Identifier | None
    completed_ids: Annotated[list[Identifier], Field(max_length=8)]
    shared_fields: DraftFields | PatientFields
    handoff_requested: bool
    last_turn_id: Identifier
    last_sequence: Annotated[int, Field(ge=1)]
    input_hash: Digest
    last_reply: DialogueReply
    policy_pin: PolicyPin | None = None
    conversation: ConversationMemory | None = None
    patient_context: PatientContext | None = None


class DialogueCommit(WireModel):
    contract_version: Literal["0.3.0", "0.4.0", "0.8.0", "0.9.0"]
    expected_revision: Revision
    generation_id: Identifier
    turn: DialogueTurn
    requests: Annotated[list[DraftIntake], Field(max_length=8)]
    submit_request_id: Identifier | None
    caller_confirmed: bool
    status: Literal["ACTIVE", "ENDED"]
    escalation_locked: bool
    dialogue_state: DialogueSnapshot


class DialogueAck(WireModel):
    call_id: Identifier
    surgery_id: PracticeId
    revision: Revision
    generation_id: Identifier
    status: Literal["ACTIVE", "DROPPED", "ENDED"]
    escalation_locked: bool
    recovery_consent: bool
    dialogue_state: DialogueSnapshot


class RequestRecord(DraftIntake):
    surgery_id: PracticeId
    call_id: Identifier
    status: Literal["DRAFT", "CONFIRMED", "SUBMITTED", "REVIEWED"]
    confirmed_at: str | None
    submitted_at: str | None
    reviewed_at: str | None
    created_at: str
    updated_at: str


class StoredTurn(WireModel):
    turn_id: Identifier
    sequence: Annotated[int, Field(ge=1)]
    generation_id: Identifier
    transcript: Annotated[str, StringConstraints(max_length=2000)]
    created_at: str
    reply: DialogueReply | None = None


class CallDetail(WireModel):
    call_id: Identifier
    surgery_id: PracticeId
    revision: Revision
    generation_id: Identifier
    status: Literal["ACTIVE", "DROPPED", "ENDED"]
    escalation_locked: bool
    recovery_consent: bool
    dialogue_state: DialogueSnapshot | None
    requests: Annotated[list[RequestRecord], Field(max_length=8)]
    turns: list[StoredTurn]
