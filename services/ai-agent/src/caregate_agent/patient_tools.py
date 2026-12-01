"""Scoped registry tool and administrative progression inside the existing dialogue engine."""

import hashlib
from datetime import date, datetime
from typing import TYPE_CHECKING, Protocol
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

from .backend import BackendClient, BackendError
from .contracts import PatientFields
from .patient_models import PatientLookup, PatientLookupAck

if TYPE_CHECKING:
    from .dialogue import Plan
    from .dialogue_store import SessionData


def today_uk() -> str:
    return datetime.now(ZoneInfo("Europe/London")).date().isoformat()


def valid_date(value: str | None, *, birth: bool = False) -> bool:
    if value is None:
        return False
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return False
    return parsed.isoformat() == value and (value <= today_uk() if birth else value >= today_uk())


def generated_patient(surgery_id: str, call_id: str) -> PatientFields:
    digest = hashlib.sha256(f"caregate-new-patient-0.9:{surgery_id}:{call_id}".encode()).hexdigest()
    names = ["Alex Morgan", "Jamie Patel", "Riley Bennett", "Sam Taylor", "Casey Reed"]
    return PatientFields(
        patient_name="Demo " + names[int(digest[:2], 16) % len(names)],
        callback_id="DEMO-CNEW" + digest[:12].upper(),
        preferred_day=None,
        patient_id="DEMO-PNEW" + digest[:12].upper(),
        date_of_birth=f"{1970 + int(digest[2:4], 16) % 30}-05-12",
    )


class PatientTools(Protocol):
    def lookup(
        self, session: "SessionData", fields: PatientFields, turn_id: str
    ) -> PatientLookupAck: ...


class BackendPatientTools:
    def __init__(self, client: BackendClient) -> None:
        self.client = client

    def lookup(
        self, session: "SessionData", fields: PatientFields, turn_id: str
    ) -> PatientLookupAck:
        body = PatientLookup(
            contract_version="0.9.0",
            generation_id=session.call.generation_id,
            expected_revision=session.call.revision,
            patient_name=fields.patient_name or "",
            date_of_birth=fields.date_of_birth or "",
            patient_id=fields.patient_id or "",
        )
        key = str(
            uuid5(
                NAMESPACE_URL,
                f"caregate-lookup:{session.call.call_id}:{turn_id}:" + body.model_dump_json(),
            )
        )
        data = self.client._send(
            "POST",
            f"/api/calls/{session.call.call_id}/patient-lookup",
            body,
            key,
            PatientLookupAck,
            {
                "call_id": session.call.call_id,
                "surgery_id": session.call.surgery_id,
                "generation_id": session.call.generation_id,
                "lookup_id": key,
            },
        )
        result = PatientLookupAck.model_validate(data)
        if result.patient and (
            result.patient.surgery_id != session.call.surgery_id
            or result.patient.patient_id != fields.patient_id
            or result.patient.date_of_birth != fields.date_of_birth
            or " ".join(result.patient.full_name.casefold().split())
            != " ".join((fields.patient_name or "").casefold().split())
        ):
            raise BackendError("Mismatched synthetic patient acknowledgement")
        return result


class PatientWorkflow:
    def __init__(self, tools: PatientTools) -> None:
        self.tools = tools

    @staticmethod
    def identity_fingerprint(fields: PatientFields) -> str:
        text = f"{fields.patient_name}|{fields.date_of_birth}|{fields.patient_id}".casefold()
        return hashlib.sha256(text.encode()).hexdigest()

    @staticmethod
    def ask(plan: "Plan", state: str, prompt: str) -> None:
        # State is validated by DialogueReply before persistence.
        plan.state = state  # type: ignore[assignment]
        plan.action, plan.template, plan.values = "ASK", "patient_question", {"prompt": prompt}

    def consent(self, plan: "Plan", session: "SessionData", accepted: bool) -> None:
        assert plan.patient_context
        if not accepted:
            plan.patient_context.new_patient_consent = False
            self.ask(
                plan,
                "COLLECTING_NAME",
                (
                    "No new profile will be created. "
                    "What is the existing fictional patient's full name?"
                ),
            )
            return
        identity = generated_patient(session.call.surgery_id, session.call.call_id)
        fields = PatientFields.model_validate(plan.shared.model_dump())
        for name in ("patient_name", "date_of_birth", "patient_id", "callback_id"):
            setattr(fields, name, getattr(identity, name))
        plan.shared = fields
        for request_id in plan.queue:
            plan.drafts[request_id].fields = fields.model_copy(deep=True)
        plan.patient_context.new_patient_consent = True
        plan.patient_context.generated_patient = fields.model_copy(deep=True)
        plan.patient_context.lookup = None

    def begin_new(self, plan: "Plan") -> None:
        if not plan.queue:
            self.ask(
                plan,
                "READY",
                "Which demo service would you like: an appointment or a blood-test request?",
            )
            return
        if plan.drafts[plan.queue[0]].intent not in {"APPOINTMENT", "BLOOD_TEST"}:
            self.ask(
                plan,
                "CORRECTING",
                (
                    "A repeat or cancellation request needs an existing fictional patient record. "
                    "Please give the registered fictional name."
                ),
            )
            return
        self.ask(
            plan,
            "AWAITING_PATIENT_CONSENT",
            (
                "May I generate a new, entirely fictional patient profile for this demo request? "
                "Say yes or no. It will only be saved when you confirm the complete request."
            ),
        )

    def question(self, plan: "Plan", session: "SessionData", turn_id: str) -> None:
        assert plan.patient_context
        if not plan.queue:
            plan.state, plan.template, plan.action, plan.values = "READY", "welcome", "ASK", {}
            return
        draft = plan.drafts[plan.queue[0]]
        fields = PatientFields.model_validate(draft.fields.model_dump())
        draft.fields = fields
        context = plan.patient_context
        if not fields.patient_name:
            self.ask(
                plan,
                "COLLECTING_NAME",
                (
                    "Of course. What is the fictional patient's full name? "
                    "Please use their registered Demo name."
                ),
            )
            return
        if not valid_date(fields.date_of_birth, birth=True):
            self.ask(
                plan,
                "COLLECTING_DOB",
                (
                    "What is their date of birth? Please say the month name or use "
                    "year, month, day "
                    "so the date is clear."
                ),
            )
            return
        if not fields.patient_id:
            self.ask(
                plan,
                "COLLECTING_PATIENT_ID",
                "And what is their demo patient ID, for example DEMO-P1001?",
            )
            return
        if context.generated_patient:
            if fields.patient_id != context.generated_patient.patient_id:
                context.generated_patient, context.new_patient_consent = None, False
                context.lookup, context.lookup_fingerprint = None, None
            else:
                context.generated_patient = fields.model_copy(deep=True)
        if not context.generated_patient:
            fingerprint = self.identity_fingerprint(fields)
            if (
                context.lookup is None
                or context.lookup_fingerprint != fingerprint
                or context.lookup.generation_id != session.call.generation_id
            ):
                try:
                    context.lookup = self.tools.lookup(session, fields, turn_id)
                    context.lookup_fingerprint = fingerprint
                except BackendError:
                    plan.state, plan.template, plan.action, plan.values = (
                        "OFFERING_HANDOFF",
                        "patient_registry_unavailable",
                        "OFFER_HANDOFF",
                        {},
                    )
                    return
            profile = context.lookup.patient
            if profile is None:
                self.ask(
                    plan,
                    "CORRECTING",
                    (
                        "Those details did not match a fictional patient in this practice. "
                        "No history was retrieved. Which name, date of birth or patient ID "
                        "would you like to correct?"
                    ),
                )
                return
            fields.patient_name, fields.callback_id = profile.full_name, profile.callback_id
            for request_id in plan.queue:
                pending_fields = PatientFields.model_validate(
                    plan.drafts[request_id].fields.model_dump()
                )
                pending_fields.patient_name, pending_fields.callback_id = (
                    profile.full_name,
                    profile.callback_id,
                )
                plan.drafts[request_id].fields = pending_fields
            plan.shared.patient_name, plan.shared.callback_id = (
                profile.full_name,
                profile.callback_id,
            )
        profile = context.lookup.patient if context.lookup else None
        history = ""
        if draft.intent == "REPEAT_PRESCRIPTION":
            if not profile or not profile.prescriptions:
                self.ask(
                    plan,
                    "CHOOSING_HISTORY",
                    (
                        "No prescription history is recorded for this fictional patient. "
                        "I cannot invent one. No prescription request can be submitted "
                        "from this record."
                    ),
                )
                return
            if fields.prescription_id is None and len(profile.prescriptions) == 1:
                fields.prescription_id = profile.prescriptions[0].prescription_id
            selected = next(
                (p for p in profile.prescriptions if p.prescription_id == fields.prescription_id),
                None,
            )
            if selected is None:
                entries = "; ".join(
                    f"{i}: {p.medication_label}, recorded {p.recorded_on}, "
                    f"reference {p.prescription_id}"
                    for i, p in enumerate(profile.prescriptions, 1)
                )
                self.ask(
                    plan,
                    "CHOOSING_HISTORY",
                    "The fictional history contains: "
                    + entries
                    + (
                        ". These are historical demo records, not recommendations. "
                        "Which recorded item should this simulated repeat request reference?"
                    ),
                )
                return
            history = (
                f"Historical fictional prescription: {selected.medication_label}; "
                f"{selected.historical_directions}; recorded {selected.recorded_on}; "
                f"reference {selected.prescription_id}. No prescription is approved or changed. "
            )
        elif draft.intent == "CANCELLATION":
            available = [
                a for a in (profile.appointments if profile else []) if a.status == "REQUESTED_DEMO"
            ]
            if not any(a.appointment_id == fields.appointment_id for a in available):
                entries = "; ".join(
                    f"{i}: {a.appointment_id}, {a.date} at {a.time}"
                    for i, a in enumerate(available, 1)
                )
                self.ask(
                    plan,
                    "CHOOSING_HISTORY",
                    "Which pending simulated appointment should this cancellation "
                    "request reference? "
                    + (entries or "There is no pending simulated appointment to cancel."),
                )
                return
        else:
            fields.reason = fields.reason or (
                "blood test" if draft.intent == "BLOOD_TEST" else "general appointment"
            )
            if not valid_date(fields.preferred_date):
                self.ask(
                    plan,
                    "COLLECTING_DATE",
                    "What date would you prefer for the simulated "
                    + ("blood test" if draft.intent == "BLOOD_TEST" else "appointment")
                    + " request?",
                )
                return
            if not fields.preferred_time:
                self.ask(
                    plan,
                    "COLLECTING_TIME",
                    (
                        "And what time would you prefer, in UK local time? "
                        "This is a request, not confirmed availability."
                    ),
                )
                return
        # Keep derived source identifiers in the actual request and shared checkpoint.
        plan.drafts[plan.queue[0]].fields = fields
        plan.shared = fields.model_copy(deep=True)
        label = {
            "APPOINTMENT": "appointment",
            "BLOOD_TEST": "blood test",
            "REPEAT_PRESCRIPTION": "repeat prescription",
            "CANCELLATION": "cancellation",
        }[draft.intent]
        detail = history or (
            f"Preferred date {fields.preferred_date}, time {fields.preferred_time} UK local time; "
            f"reason: {fields.reason}. "
            if draft.intent != "CANCELLATION"
            else f"Appointment reference {fields.appointment_id}. "
        )
        summary = (
            f"Simulated {label} request for {fields.patient_name}, "
            f"date of birth {fields.date_of_birth}, patient ID {fields.patient_id}. " + detail
        )
        if fields.additional_info:
            summary += "Additional administrative note: " + fields.additional_info + ". "
        if context.generated_patient:
            summary += "A new fictional patient profile will also be saved. "
        plan.state, plan.template, plan.action, plan.values = (
            "AWAITING_CONFIRMATION",
            "patient_confirm",
            "CONFIRM",
            {"lead": "", "summary": summary},
        )

    def select_history(self, plan: "Plan", choice: int) -> None:
        assert plan.patient_context
        profile = plan.patient_context.lookup.patient if plan.patient_context.lookup else None
        if not profile or not plan.queue:
            raise ValueError("No verified history to select")
        fields = PatientFields.model_validate(plan.drafts[plan.queue[0]].fields.model_dump())
        if plan.drafts[plan.queue[0]].intent == "REPEAT_PRESCRIPTION":
            fields.prescription_id = profile.prescriptions[choice - 1].prescription_id
        else:
            rows = [a for a in profile.appointments if a.status == "REQUESTED_DEMO"]
            fields.appointment_id = rows[choice - 1].appointment_id
        plan.drafts[plan.queue[0]].fields = fields
        plan.shared = fields.model_copy(deep=True)
