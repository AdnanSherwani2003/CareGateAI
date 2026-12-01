"""Bounded conversational proposals: no executable tools, policy text or confirmation authority."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator

from .contracts import Identifier, PatientFields, PracticeId, WireModel
from .retrieval_models import Topic

DemoKind = Literal["patients", "doctors", "slots"]
ConversationAct = Literal[
    "ADMIN",
    "POLICY",
    "GREETING",
    "AUDIO_CHECK",
    "SMALL_TALK",
    "THANKS",
    "GOODBYE",
    "AFFIRM",
    "DECLINE",
    "CLARIFY",
    "MEDICAL",
    "DEMO_DATA",
    "SELECT_DEMO",
    "CREATE_DEMO_PATIENT",
    "SELECT_HISTORY",
]


class ConversationMessage(WireModel):
    role: Literal["user", "assistant"]
    content: Annotated[str, StringConstraints(min_length=1, max_length=2000)]


class ConversationMemory(WireModel):
    surgery_id: PracticeId
    call_id: Identifier
    messages: Annotated[list[ConversationMessage], Field(max_length=8)]
    policy_topic: Topic | None
    demo_kind: DemoKind | None


class ConversationProposal(WireModel):
    act: ConversationAct
    intents: Annotated[
        list[Literal["APPOINTMENT", "BLOOD_TEST", "REPEAT_PRESCRIPTION", "CANCELLATION"]],
        Field(max_length=4),
    ]
    fields: PatientFields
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
    replace_active: bool
    policy_topic: Topic | None
    demo_kind: DemoKind | None
    demo_choice: Annotated[int, Field(ge=1, le=3)] | None
    history_choice: Annotated[int, Field(ge=1, le=10)] | None = None
    tone: Literal["warm", "brief"]

    @model_validator(mode="after")
    def authority(self) -> "ConversationProposal":
        updates = (
            self.intents
            or self.clear_fields
            or self.replace_active
            or any(self.fields.model_dump().values())
        )
        if updates and self.act != "ADMIN":
            raise ValueError("Only an administrative proposal may update intake")
        if (self.act == "DEMO_DATA") != (self.demo_kind is not None):
            raise ValueError("Demo kind requires a demo-data request")
        if (self.act == "SELECT_DEMO") != (self.demo_choice is not None):
            raise ValueError("Demo selection requires a bounded choice")
        if self.policy_topic is not None and self.act != "POLICY":
            raise ValueError("Policy topic requires a policy query")
        if (self.act == "SELECT_HISTORY") != (self.history_choice is not None):
            raise ValueError("History selection requires a bounded choice")
        return self
