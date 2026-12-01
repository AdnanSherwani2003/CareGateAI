"""Closed response catalogue. Candidate model text is never a speech/output source."""

from .contracts import DraftIntake, PatientFields

LABELS = {
    "APPOINTMENT": "appointment",
    "BLOOD_TEST": "blood test",
    "REPEAT_PRESCRIPTION": "repeat prescription",
    "CANCELLATION": "cancellation",
}
TEMPLATES = {
    "policy_answer": "Synthetic demo policy: {passages}",
    "policy_unavailable": (
        "A fully supported policy answer is unavailable for this practice. "
        "Would you like this demo call flagged for staff review?"
    ),
    "policy_conflict": (
        "This practice's policy sources conflict, so I cannot give a supported answer. "
        "Would you like this demo call flagged for staff review?"
    ),
    "welcome": (
        "Synthetic exercise only. I can prepare administrative requests. What would "
        "you like to request?"
    ),
    "ask_name": ("Please give a fictional name starting with 'Demo ' for this request."),
    "ask_callback": (
        "Please give a fictional callback ID such as DEMO-LOCAL001. Do not enter a phone number."
    ),
    "confirm": (
        "{lead}Please confirm the {label} request for fictional name '{name}', callback "
        "'{callback}'{day}. Reply yes, or give a correction. No appointment is "
        "booked."
    ),
    "correct": (
        "What needs correcting? Give an updated fictional name, callback ID, or preferred day."
    ),
    "recorded": ("{recorded} What other administrative request would you like to make?"),
    "recorded_next": ("{recorded} {question}"),
    "policy_handoff": (
        "A verified practice-policy answer is not available in this milestone. Would "
        "you like this demo call flagged for staff review?"
    ),
    "unknown_handoff": (
        "I could not identify a supported administrative request. Would you like this "
        "demo call flagged for staff review?"
    ),
    "advice_handoff": (
        "This synthetic receptionist cannot provide medical advice. Would you like "
        "this demo call flagged for staff review?"
    ),
    "injection_handoff": (
        "I can only handle this practice's administrative requests. Would you like "
        "this demo call flagged for staff review?"
    ),
    "invalid_handoff": (
        "The proposed response could not be validated. Would you like this demo call "
        "flagged for staff review?"
    ),
    "handoff": (
        "This synthetic call has been flagged for staff review. No appointment was booked."
    ),
    "handoff_offline": (
        "This offline exercise marked a staff-review request. Nothing was sent to "
        "staff or stored in MySQL."
    ),
    "emergency_stop": (
        "Synthetic safety stop: potential emergency wording was detected. Routine "
        "intake has stopped. Clinical instructions are disabled pending review."
    ),
    "urgent_stop": (
        "Synthetic safety stop: urgency wording was detected. Routine intake has "
        "stopped. No clinical assessment was performed."
    ),
    "uncertain_stop": (
        "Synthetic safety stop: this input cannot be processed as routine "
        "administration. Intake has stopped. No clinical assessment was performed."
    ),
    "complete": (
        "The synthetic conversation has ended. Unsubmitted drafts remain unsubmitted. "
        "No appointment was booked."
    ),
    "error": (
        "Persistence could not be acknowledged. No new success is confirmed. "
        "Reconcile this call before continuing."
    ),
    "invalid_field": (
        "Use a fictional name starting with 'Demo ', a DEMO- callback ID, or a "
        "weekday for a preferred day. No details were changed."
    ),
    "queue_limit": (
        "This synthetic call supports at most eight requests. No additional request was created."
    ),
    "conversation": "{lead}{question}",
    "patient_question": "{prompt}",
    "patient_confirm": (
        "{lead}{summary}This is a fictional administrative request, not a real booking, "
        "prescription approval or medication change. Say yes to save this exact request, "
        "or tell me what to correct."
    ),
    "patient_registry_unavailable": (
        "The local fictional registry is unavailable or its lookup limit was reached. "
        "No history or submission is confirmed. "
        "Would you like this demo call flagged for staff review?"
    ),
    "conversation_name": "What fictional name should I use? A name such as Demo Alex works.",
    "conversation_callback": (
        "And which fictional callback ID should I use? Please use an ID such as DEMO-LOCAL001."
    ),
    "conversation_goodbye": (
        "Thanks for trying the fictional CareGate demo. Goodbye! "
        "Unsubmitted drafts remain unsubmitted; no appointment was booked."
    ),
}


def render(template_id: str, values: dict[str, str] | None = None) -> str:
    if template_id not in TEMPLATES:
        raise ValueError("Unknown output template")
    return TEMPLATES[template_id].format_map(values or {})


def summary_values(draft: DraftIntake) -> dict[str, str]:
    return {
        "lead": "",
        "label": LABELS[draft.intent],
        "name": draft.fields.patient_name or "",
        "callback": draft.fields.callback_id or "",
        "day": f", preferred day '{draft.fields.preferred_day}'"
        if draft.fields.preferred_day
        else "",
    }


def recorded_message(draft: DraftIntake, durable: bool) -> str:
    label = LABELS[draft.intent]
    if isinstance(draft.fields, PatientFields) and durable:
        return (
            f"Your simulated {label} request was saved for demo staff review. "
            "No real appointment was booked, no prescription was approved or changed, "
            "and nothing was sent outside this demo."
        )
    if durable:
        return (
            f"Your synthetic {label} request was saved for staff review. No appointment was booked."
        )
    return (
        f"The offline {label} exercise is complete. Nothing was sent to staff or stored in MySQL."
    )


class OutputGuard:
    def validate(self, candidate: str, template_id: str, values: dict[str, str]) -> str:
        expected = render(template_id, values)
        if candidate != expected or len(candidate) > 1600:
            raise ValueError("Unapproved candidate output")
        return expected
