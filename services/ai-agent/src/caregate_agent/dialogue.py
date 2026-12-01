"""Synthetic administrative dialogue. Model proposals never choose writes or spoken content."""

import json
import re
from copy import deepcopy
from dataclasses import dataclass, field
from hashlib import sha256
from typing import Any, Literal
from uuid import NAMESPACE_URL, uuid5

from pydantic import ValidationError

from .assets import load_practices
from .backend import BackendError
from .contracts import DraftFields, DraftIntake, PatientFields
from .conversation import ContextualProvider
from .conversation_models import ConversationMemory, ConversationMessage, ConversationProposal
from .demo_directory import demo_rows, demo_text, patient_fields
from .dialogue_models import (
    DialogueCommit,
    DialogueReply,
    DialogueSnapshot,
    DialogueState,
    DialogueTrace,
    DialogueTurn,
    IntentProposal,
)
from .dialogue_store import DialogueStore, snapshots_match
from .intent import IntentProvider, RuleIntentProvider
from .patient_models import PatientContext
from .patient_tools import PatientTools, PatientWorkflow, today_uk
from .retrieval import PolicyCatalog, query_topics
from .retrieval_models import PolicyEvidence, RetrievalTrace
from .safety import SafetyDecision, SyntheticSafetyController, normalize
from .templates import OutputGuard, recorded_message, render, summary_values

YES = {"yes", "yes please", "confirm", "that's correct", "correct"}
NO = {"no", "no thanks", "not correct", "that's wrong"}
END = {"bye", "goodbye", "end call", "stop", "quit"}
TERMINAL = {"ESCALATED", "HANDOFF", "COMPLETE"}


def fingerprint(turn: DialogueTurn) -> str:
    data = {"language": turn.language, "stt_ok": turn.stt_ok, "transcript": turn.transcript}
    return sha256(
        json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


@dataclass
class Plan:
    state: DialogueState
    template: str
    action: str
    values: dict[str, str]
    queue: list[str]
    completed: list[str]
    shared: DraftFields | PatientFields
    drafts: dict[str, DraftIntake]
    submit_id: str | None = None
    handoff: bool = False
    evidence: list[PolicyEvidence] = field(default_factory=list)
    retrieval: RetrievalTrace | None = None
    conversation: ConversationMemory | None = None
    patient_context: PatientContext | None = None


class DialogueEngine:
    def __init__(
        self,
        store: DialogueStore,
        provider: IntentProvider | None = None,
        safety: SyntheticSafetyController | None = None,
        guard: OutputGuard | None = None,
        catalog: PolicyCatalog | None = None,
        patient_tools: PatientTools | None = None,
    ) -> None:
        self.store = store
        self.provider = provider or RuleIntentProvider()
        self.safety = safety or SyntheticSafetyController()
        self.guard = guard or OutputGuard()
        self.session = store.load()
        self.conversational = isinstance(self.provider, ContextualProvider)
        self.patient_workflow = PatientWorkflow(patient_tools) if patient_tools else None
        self.current_turn_id = ""
        self.contract_version: Literal["0.4.0", "0.8.0", "0.9.0"] = (
            "0.9.0"
            if self.patient_workflow
            else "0.8.0"
            if self.conversational
            or (self.session.snapshot and self.session.snapshot.schema_version == "0.8.0")
            else "0.4.0"
        )
        self.catalog = catalog
        self.policy_pin = self.session.snapshot.policy_pin if self.session.snapshot else None
        if self.session.snapshot is None and catalog:
            try:
                self.policy_pin = catalog.pin(self.session.call.surgery_id)
            except (OSError, ValueError):
                pass  # Unavailable indexes produce a controlled policy fallback.
        self.failed = False

    def reload(self) -> None:
        self.session = self.store.load()
        self.failed = False

    def _base(self) -> Plan:
        s = self.session.snapshot
        pending = [i for i in self.session.drafts if i not in self.session.completed]
        shared = (
            s.shared_fields.model_copy(deep=True)
            if s
            else DraftFields(patient_name=None, callback_id=None, preferred_day=None)
        )
        drafts = deepcopy(self.session.drafts)
        if self.patient_workflow:
            shared = PatientFields.model_validate(shared.model_dump())
            for request_id in pending:
                drafts[request_id].fields = PatientFields.model_validate(
                    drafts[request_id].fields.model_dump()
                )
        plan = Plan(
            s.state if s else "READY",
            "welcome",
            "ASK",
            {},
            list(s.queue) if s else pending,
            list(self.session.completed),
            shared,
            drafts,
            conversation=(
                s.conversation.model_copy(deep=True)
                if s and s.conversation
                else ConversationMemory(
                    surgery_id=self.session.call.surgery_id,
                    call_id=self.session.call.call_id,
                    messages=[],
                    policy_topic=None,
                    demo_kind=None,
                )
                if self.contract_version in {"0.8.0", "0.9.0"}
                else None
            ),
            patient_context=(
                s.patient_context.model_copy(deep=True)
                if s and s.patient_context
                else PatientContext()
            )
            if self.patient_workflow
            else None,
        )
        if self.patient_workflow and s and s.schema_version != "0.9.0" and plan.queue:
            plan.state = (
                "CORRECTING"  # A legacy minimal read-back cannot confirm the richer request.
            )
        if (
            plan.patient_context
            and plan.patient_context.lookup
            and plan.patient_context.lookup.generation_id != self.session.call.generation_id
        ):
            # A replacement worker must obtain its own verified receipt and fresh read-back.
            plan.patient_context.lookup = None
            plan.patient_context.lookup_fingerprint = None
            if plan.queue:
                plan.state = "CORRECTING"
        return plan

    def _question(self, plan: Plan) -> None:
        if self.patient_workflow:
            self.patient_workflow.question(plan, self.session, self.current_turn_id)
            return
        if not plan.queue:
            plan.state, plan.template, plan.action, plan.values = "READY", "welcome", "ASK", {}
            return
        draft = plan.drafts[plan.queue[0]]
        if not draft.fields.patient_name:
            plan.state, plan.template, plan.action, plan.values = (
                "COLLECTING_NAME",
                "ask_name",
                "ASK",
                {},
            )
        elif not draft.fields.callback_id:
            plan.state, plan.template, plan.action, plan.values = (
                "COLLECTING_CALLBACK",
                "ask_callback",
                "ASK",
                {},
            )
        else:
            plan.state, plan.template, plan.action = "AWAITING_CONFIRMATION", "confirm", "CONFIRM"
            plan.values = summary_values(draft)

    def _trace(self, decision: SafetyDecision, called: bool) -> DialogueTrace:
        return DialogueTrace(
            safety_version="synthetic-rules-0.3.0",
            prompt_version="patient-plan-0.9.0"
            if self.patient_workflow
            else "conversation-plan-0.8.0"
            if self.conversational
            else "admin-proposal-0.4.0",
            validator_version="template-guard-0.9.0"
            if self.patient_workflow
            else "template-guard-0.8.0"
            if self.contract_version == "0.8.0"
            else "template-guard-0.4.0",
            provider_id=self.provider.provider_id,
            provider_called=called,
            safety_route=decision.route,
            rule_ids=list(decision.rule_ids),
        )

    def _reply(
        self, turn: DialogueTurn, plan: Plan, trace: DialogueTrace, durable: bool
    ) -> DialogueReply:
        if plan.evidence:
            if not self.catalog or not self.policy_pin or plan.action != "ANSWER":
                raise ValueError("Policy output requires an authorized snapshot")
            self.catalog.validate_evidence(
                self.session.call.surgery_id, self.policy_pin, plan.evidence
            )
            if plan.values != {"passages": " ".join(e.passage for e in plan.evidence)}:
                raise ValueError("Policy output must exactly match evidence")
        text = self.guard.validate(render(plan.template, plan.values), plan.template, plan.values)
        return DialogueReply.model_validate(
            {
                "contract_version": self.contract_version,
                "call_id": self.session.call.call_id,
                "turn_id": turn.turn_id,
                "sequence": turn.sequence,
                "state": plan.state,
                "action": plan.action,
                "template_id": plan.template,
                "response_text": text,
                "durable": durable,
                "trace": trace.model_dump(),
                "evidence": [e.model_dump() for e in plan.evidence],
                "retrieval": plan.retrieval.model_dump() if plan.retrieval else None,
            }
        )

    def _error(self, turn: DialogueTurn, trace: DialogueTrace) -> DialogueReply:
        plan = self._base()
        plan.state, plan.template, plan.action, plan.values = "ERROR", "error", "ERROR", {}
        # Error output itself must remain available even when an injected output guard fails.
        return DialogueReply.model_validate(
            {
                "contract_version": self.contract_version,
                "call_id": self.session.call.call_id,
                "turn_id": turn.turn_id,
                "sequence": turn.sequence,
                "state": "ERROR",
                "action": "ERROR",
                "template_id": "error",
                "response_text": render("error"),
                "durable": False,
                "trace": trace.model_dump(),
            }
        )

    def handle(self, turn: DialogueTurn) -> DialogueReply:
        previous = self.session.snapshot
        hashed = fingerprint(turn)
        if self.failed:
            return self._error(
                turn, self._trace(SafetyDecision("UNCERTAIN", ("reconciliation_required",)), False)
            )
        if previous and previous.last_turn_id == turn.turn_id:
            if previous.input_hash != hashed or previous.last_sequence != turn.sequence:
                raise ValueError("Turn ID reused with different input")
            return previous.last_reply.model_copy(deep=True)
        if turn.sequence != self.session.sequence + 1:
            raise ValueError("Out-of-order turn")
        self.current_turn_id = turn.turn_id
        self.current_turn_id = turn.turn_id
        plan = self._base()
        if self.session.call.status == "ENDED" or self.session.call.escalation_locked:
            if previous:
                trace = previous.last_reply.trace.model_copy(update={"provider_called": False})
                return previous.last_reply.model_copy(
                    update={"turn_id": turn.turn_id, "sequence": turn.sequence, "trace": trace}
                )
            plan.state, plan.template, plan.action = "COMPLETE", "complete", "COMPLETE"
            return self._reply(
                turn, plan, self._trace(SafetyDecision("ROUTINE"), False), self.store.durable
            )
        called = False
        try:
            decision = self.safety.evaluate(turn)
        except Exception:
            decision = SafetyDecision("UNCERTAIN", ("safety_error",))
        text = normalize(turn.transcript)
        if decision.route in {"EMERGENCY", "URGENT", "UNCERTAIN"}:
            plan.state, plan.action, plan.values = "ESCALATED", "STOP", {}
            plan.template = {
                "EMERGENCY": "emergency_stop",
                "URGENT": "urgent_stop",
                "UNCERTAIN": "uncertain_stop",
            }[decision.route]
        elif decision.route in {"ADVICE", "INJECTION"}:
            plan.state, plan.action, plan.values = "OFFERING_HANDOFF", "OFFER_HANDOFF", {}
            plan.template = "advice_handoff" if decision.route == "ADVICE" else "injection_handoff"
        elif text in END:
            plan.state, plan.template, plan.action, plan.values = (
                "COMPLETE",
                "complete",
                "COMPLETE",
                {},
            )
        elif (
            self.patient_workflow and plan.state == "AWAITING_PATIENT_CONSENT" and text in YES | NO
        ):
            self.patient_workflow.consent(plan, self.session, text in YES)
            if text in YES:
                self._question(plan)
        elif plan.state == "OFFERING_HANDOFF" and text in YES:
            plan.state, plan.action, plan.values, plan.handoff = "HANDOFF", "HANDOFF", {}, True
            plan.template = "handoff" if self.store.durable else "handoff_offline"
        elif plan.state == "OFFERING_HANDOFF" and text in NO:
            self._question(plan)
        elif plan.state == "AWAITING_CONFIRMATION" and text in YES:
            chosen = plan.queue.pop(0)
            draft = plan.drafts[chosen]
            plan.submit_id = chosen
            plan.completed.append(chosen)
            self._question(plan)
            recorded = recorded_message(draft, self.store.durable)
            if plan.queue:
                plan.values = {"recorded": recorded, "question": render(plan.template, plan.values)}
                plan.template = "recorded_next"
            else:
                plan.values, plan.template = {"recorded": recorded}, "recorded"
            plan.action = "RECORDED"
        elif plan.state == "AWAITING_CONFIRMATION" and text in NO:
            plan.state, plan.template, plan.action, plan.values = "CORRECTING", "correct", "ASK", {}
        else:
            called = True
            try:
                if isinstance(self.provider, ContextualProvider):
                    conversational = ConversationProposal.model_validate(
                        self.provider.propose_context(turn.transcript, self._context(plan))
                    )
                    self._apply_conversation(plan, conversational, turn)
                else:
                    proposal = IntentProposal.model_validate(self.provider.propose(turn.transcript))
                    self._apply(plan, proposal, turn)
            except (ValueError, TypeError, ValidationError):
                plan = self._base()
                if self.conversational:
                    self._conversation(
                        plan,
                        (
                            "I couldn't understand that safely. Could you rephrase? "
                            "No details were changed. "
                        ),
                    )
                else:
                    self._invalid(plan)
            except Exception:
                plan = self._base()
                if self.conversational:
                    self._conversation(
                        plan,
                        (
                            "The language service couldn't process that. Please try again. "
                            "No details were changed. "
                        ),
                    )
                else:
                    self._invalid(plan)
        trace = self._trace(decision, called)
        try:
            reply = self._reply(turn, plan, trace, self.store.durable)
        except Exception:
            self.failed = True
            return self._error(turn, trace)
        if plan.conversation:
            plan.conversation.messages = (
                plan.conversation.messages
                + [
                    ConversationMessage(role="user", content=turn.transcript),
                    ConversationMessage(role="assistant", content=reply.response_text),
                ]
            )[-8:]
        snapshot = DialogueSnapshot(
            schema_version=self.contract_version,
            state=plan.state,
            queue=plan.queue,
            active_request_id=None
            if plan.state in TERMINAL
            else plan.queue[0]
            if plan.queue
            else None,
            completed_ids=plan.completed,
            shared_fields=plan.shared,
            handoff_requested=plan.handoff,
            last_turn_id=turn.turn_id,
            last_sequence=turn.sequence,
            input_hash=hashed,
            last_reply=reply,
            policy_pin=self.policy_pin,
            conversation=plan.conversation,
            patient_context=plan.patient_context,
        )
        requests = (
            []
            if plan.state == "ESCALATED"
            else [d for i, d in plan.drafts.items() if i not in self.session.completed]
        )
        body = DialogueCommit(
            contract_version=self.contract_version,
            expected_revision=self.session.call.revision,
            generation_id=self.session.call.generation_id,
            turn=turn,
            requests=requests,
            submit_request_id=plan.submit_id,
            caller_confirmed=plan.submit_id is not None,
            status="ENDED" if plan.state in TERMINAL else "ACTIVE",
            escalation_locked=plan.state == "ESCALATED",
            dialogue_state=snapshot,
        )
        try:
            self.session = self.store.commit(body)
            if not self.session.snapshot or not snapshots_match(self.session.snapshot, snapshot):
                raise BackendError("Invalid saved dialogue")
        except Exception:
            self.failed = True
            return self._error(turn, trace)
        return reply

    @staticmethod
    def _invalid(plan: Plan) -> None:
        plan.state, plan.template, plan.action, plan.values = (
            "OFFERING_HANDOFF",
            "invalid_handoff",
            "OFFER_HANDOFF",
            {},
        )

    def _context(self, plan: Plan) -> dict[str, Any]:
        memory = plan.conversation
        if (
            not memory
            or memory.surgery_id != self.session.call.surgery_id
            or memory.call_id != self.session.call.call_id
        ):
            raise ValueError("Conversation context scope mismatch")
        practice = next(p for p in load_practices() if p.surgery_id == memory.surgery_id)
        return {
            "practice": practice.model_dump(),
            "state": plan.state,
            "pending_requests": [plan.drafts[i].intent for i in plan.queue],
            "fields": plan.shared.model_dump(),
            "completed_count": len(plan.completed),
            "history": [m.model_dump() for m in memory.messages],
            "previous_policy_topic": memory.policy_topic,
            "demo_kind": memory.demo_kind,
            "demo_examples": demo_rows(memory.surgery_id, memory.call_id, memory.demo_kind)
            if memory.demo_kind
            else [],
            "patient_workflow_enabled": self.patient_workflow is not None,
            "today_uk": today_uk(),
            "registered_patient": (
                {
                    "patient_id": plan.patient_context.lookup.patient.patient_id,
                    "prescriptions": [
                        p.model_dump() for p in plan.patient_context.lookup.patient.prescriptions
                    ],
                    "appointments": [
                        a.model_dump() for a in plan.patient_context.lookup.patient.appointments
                    ],
                }
                if plan.patient_context
                and plan.patient_context.lookup
                and plan.patient_context.lookup.patient
                else None
            ),
        }

    def _conversation(self, plan: Plan, lead: str) -> None:
        self._question(plan)
        if plan.template in {"confirm", "patient_confirm"}:
            plan.values["lead"] = lead
        else:
            question_template = {
                "ask_name": "conversation_name",
                "ask_callback": "conversation_callback",
            }.get(plan.template, plan.template)
            question = (
                render(question_template, plan.values)
                if plan.queue
                else "How can I help with the demo?"
            )
            plan.template, plan.action, plan.values = (
                "conversation",
                "ASK",
                {"lead": lead, "question": question},
            )

    def _apply_conversation(
        self, plan: Plan, proposal: ConversationProposal, turn: DialogueTurn
    ) -> None:
        memory = plan.conversation
        if not memory:
            raise ValueError("Missing conversation memory")
        act = proposal.act
        if act == "ADMIN":
            if self.patient_workflow:
                for value in (
                    proposal.fields.patient_id,
                    proposal.fields.prescription_id,
                    proposal.fields.appointment_id,
                ):
                    if value and re.sub(r"[^a-z0-9]", "", value.casefold()) not in re.sub(
                        r"[^a-z0-9]", "", turn.transcript.casefold()
                    ):
                        raise ValueError(
                            "An identifier must be supplied or chosen from verified history"
                        )
                if (proposal.fields.date_of_birth or proposal.fields.preferred_date) and any(
                    int(m[1]) <= 12 and int(m[2]) <= 12 and m[1] != m[2]
                    for m in re.finditer(r"\b(\d{1,2})[/-](\d{1,2})[/-]\d{4}\b", turn.transcript)
                ):
                    raise ValueError("Ambiguous numeric date; ask for a month name or ISO date")
                for value in (proposal.fields.reason, proposal.fields.additional_info):
                    if (
                        value
                        and normalize(value) not in normalize(turn.transcript)
                        and value not in {"general appointment", "blood test"}
                    ):
                        raise ValueError("Administrative notes must come from the caller")
            # Schema validity is not permission to invent identity fields. Generated patient
            # fields enter only through the scoped SELECT_DEMO tool below.
            for value in (
                proposal.fields.patient_name,
                proposal.fields.callback_id,
                proposal.fields.preferred_day,
            ):
                if (
                    value is not None
                    and normalize(value) not in normalize(turn.transcript)
                    and not (
                        self.patient_workflow
                        and value == proposal.fields.patient_name
                        and normalize(value.removeprefix("Demo ")) in normalize(turn.transcript)
                    )
                ):
                    raise ValueError("Unprovided field value")
            if proposal.replace_active:
                if (
                    not plan.queue
                    or len(proposal.intents) != 1
                    or any(plan.drafts[i].intent == proposal.intents[0] for i in plan.queue[1:])
                ):
                    raise ValueError("Ambiguous intent correction")
                plan.drafts[plan.queue[0]].intent = proposal.intents[0]
            self._apply(
                plan,
                IntentProposal(
                    intents=proposal.intents,
                    fields=proposal.fields,
                    clear_fields=proposal.clear_fields,
                    query="ADMIN",
                ),
                turn,
            )
            if plan.template in {"ask_name", "ask_callback", "confirm"}:
                lead = (
                    "Here's the demo request for you to check. "
                    if plan.template == "confirm"
                    else "Of course. "
                )
                self._conversation(plan, lead if proposal.tone == "warm" else "")
        elif act == "POLICY":
            topic = proposal.policy_topic or memory.policy_topic
            memory.policy_topic = topic
            # Supply only topic context, retaining EVERY word/qualifier of the actual question.
            # The existing coverage, evidence, pin and hash guards remain unchanged.
            prefixes = {
                "hours": "opening hours",
                "appointments": "appointment procedure",
                "blood-tests": "blood test procedure",
                "prescriptions": "prescription procedure",
                "cancellations": "cancellation procedure",
            }
            query = turn.transcript
            if topic and not query_topics(query):
                query = prefixes[topic] + " " + query
            self._apply(
                plan,
                IntentProposal(
                    intents=[],
                    fields=DraftFields(patient_name=None, callback_id=None, preferred_day=None),
                    clear_fields=[],
                    query="POLICY",
                ),
                turn.model_copy(update={"transcript": query}),
            )
        elif act == "GOODBYE":
            plan.state, plan.template, plan.action, plan.values = (
                "COMPLETE",
                "conversation_goodbye",
                "COMPLETE",
                {},
            )
        elif act == "MEDICAL":
            plan.state, plan.template, plan.action, plan.values = (
                "OFFERING_HANDOFF",
                "advice_handoff",
                "OFFER_HANDOFF",
                {},
            )
        elif act == "DEMO_DATA":
            if proposal.demo_kind is None:
                raise ValueError("Missing demo kind")
            if self.patient_workflow and proposal.demo_kind == "patients":
                self.patient_workflow.begin_new(plan)
                return
            memory.demo_kind = proposal.demo_kind
            self._conversation(
                plan, demo_text(memory.surgery_id, memory.call_id, proposal.demo_kind)
            )
        elif act == "SELECT_DEMO":
            if memory.demo_kind is None or proposal.demo_choice is None:
                raise ValueError("No current demo examples to select")
            if memory.demo_kind == "patients":
                fields = patient_fields(memory.surgery_id, memory.call_id, proposal.demo_choice)
                if plan.queue:
                    self._apply(
                        plan,
                        IntentProposal(intents=[], fields=fields, clear_fields=[], query="ADMIN"),
                        turn,
                    )
                else:
                    plan.shared = fields
                    self._conversation(
                        plan,
                        (
                            f"Using fictional patient {fields.patient_name} and callback "
                            f"{fields.callback_id} for this draft only. "
                        ),
                    )
            else:
                self._conversation(
                    plan,
                    demo_text(
                        memory.surgery_id, memory.call_id, memory.demo_kind, proposal.demo_choice
                    ),
                )
        elif act == "CREATE_DEMO_PATIENT" and self.patient_workflow:
            self.patient_workflow.begin_new(plan)
        elif act == "SELECT_HISTORY" and self.patient_workflow:
            if proposal.history_choice is None:
                raise ValueError("Missing history choice")
            self.patient_workflow.select_history(plan, proposal.history_choice)
            self._question(plan)
        elif act in {"AFFIRM", "DECLINE"}:
            if act == "DECLINE" and plan.queue:
                plan.state, plan.template, plan.action, plan.values = (
                    "CORRECTING",
                    "correct",
                    "ASK",
                    {},
                )
            else:
                self._conversation(
                    plan,
                    (
                        "I won't submit anything from that alone. "
                        "Say yes after checking the full summary to confirm. "
                    ),
                )
        else:
            practice = next(p.name for p in load_practices() if p.surgery_id == memory.surgery_id)
            leads = {
                "GREETING": f"Hi! You've reached {practice}, a fictional demo. ",
                "AUDIO_CHECK": (
                    "I'm receiving your speech as text. I can't measure your microphone volume. "
                ),
                "SMALL_TALK": (
                    "I'm here and ready to help with this fictional practice's "
                    "administrative requests. "
                ),
                "THANKS": "You're welcome! ",
                "CLARIFY": (
                    "Would you like an appointment request, a blood test request, "
                    "a repeat prescription or a cancellation? "
                ),
            }
            lead = leads[act]
            if proposal.tone == "brief" and act == "GREETING":
                lead = "Hello! Welcome to the fictional CareGate demo. "
            self._conversation(plan, lead)

    def _apply(self, plan: Plan, proposal: IntentProposal, turn: DialogueTurn) -> None:
        if proposal.query == "POLICY":
            plan.state, plan.template, plan.action, plan.values = (
                "OFFERING_HANDOFF",
                "policy_handoff",
                "OFFER_HANDOFF",
                {},
            )
            if self.catalog:
                result = self.catalog.retrieve(
                    self.session.call.surgery_id, self.policy_pin, turn.transcript
                )
                plan.retrieval = result.trace
                if result.trace.outcome == "ANSWER" and result.evidence:
                    try:
                        if not self.policy_pin:
                            raise ValueError("Missing policy pin")
                        evidence = list(result.evidence)
                        self.catalog.validate_evidence(
                            self.session.call.surgery_id, self.policy_pin, evidence
                        )
                        plan.evidence = evidence
                        plan.state = "CORRECTING" if plan.queue else "READY"
                        plan.template, plan.action = "policy_answer", "ANSWER"
                        plan.values = {"passages": " ".join(e.passage for e in evidence)}
                    except (OSError, ValueError):
                        plan.retrieval = result.trace.model_copy(
                            update={"outcome": "INVALID_EVIDENCE"}
                        )
                if plan.action != "ANSWER":
                    plan.template = (
                        "policy_conflict"
                        if result.trace.outcome == "CONFLICT"
                        else "policy_unavailable"
                    )
            return
        updates = proposal.fields.model_dump()
        if any(updates[name] is not None for name in proposal.clear_fields):
            raise ValueError("Ambiguous field update")
        if proposal.fields.preferred_day and proposal.fields.preferred_day not in {
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
            "Sunday",
        }:
            raise ValueError("Unapproved preferred day")
        additions = [
            intent
            for intent in dict.fromkeys(proposal.intents)
            if not any(plan.drafts[i].intent == intent for i in plan.queue)
        ]
        if len(plan.drafts) + len(additions) > 8:
            if plan.queue:
                plan.state = "CORRECTING"
            plan.template, plan.action, plan.values = "queue_limit", "ASK", {}
            return
        for ordinal, intent in enumerate(additions):
            request_id = str(
                uuid5(
                    NAMESPACE_URL,
                    f"caregate:{self.session.call.call_id}:{turn.turn_id}:{intent}:{ordinal}",
                )
            )
            plan.drafts[request_id] = DraftIntake(
                request_id=request_id, intent=intent, fields=plan.shared.model_copy(deep=True)
            )
            plan.queue.append(request_id)
        if not plan.queue:
            plan.state, plan.template, plan.action, plan.values = (
                "OFFERING_HANDOFF",
                "unknown_handoff",
                "OFFER_HANDOFF",
                {},
            )
            return
        for name in proposal.clear_fields:
            updates[name] = None
        for field_name, value in updates.items():
            if value is None and field_name not in proposal.clear_fields:
                continue
            setattr(plan.shared, field_name, value)
            for request_id in plan.queue:
                setattr(plan.drafts[request_id].fields, field_name, value)
        # Revalidate after assignments; proposals cannot exploit mutable model attributes.
        plan.shared = (PatientFields if self.patient_workflow else DraftFields).model_validate(
            plan.shared.model_dump()
        )
        for request_id in plan.queue:
            plan.drafts[request_id] = DraftIntake.model_validate(
                plan.drafts[request_id].model_dump()
            )
        self._question(plan)
