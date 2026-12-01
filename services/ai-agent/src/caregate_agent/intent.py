"""Replaceable proposal interface. The deterministic English parser needs no model/API key."""

import re
from typing import Protocol

from .contracts import DraftFields
from .dialogue_models import AdminIntent, IntentProposal
from .safety import normalize


class IntentProvider(Protocol):
    provider_id: str

    def propose(self, text: str) -> object: ...


class RuleIntentProvider:
    provider_id = "local-admin-parser-0.4.0"

    def propose(self, text: str) -> object:
        lowered = normalize(text)
        found: list[tuple[int, AdminIntent]] = []
        patterns: list[tuple[AdminIntent, str]] = [
            ("BLOOD_TEST", r"\bblood\s*test\b"),
            ("REPEAT_PRESCRIPTION", r"\b(?:repeat prescription|prescription|refill)\b"),
            ("CANCELLATION", r"\b(?:cancel|cancellation)\b"),
        ]
        for intent, pattern in patterns:
            match = re.search(pattern, lowered)
            if match:
                found.append((match.start(), intent))
        # Remove compound phrases before detecting a separate appointment request.
        # "cancel my appointment" and "blood test appointment" each describe one intent.
        appointments = re.sub(r"\bcancel(?:lation)?(?: my| the| an)? appointment\b", "", lowered)
        appointments = re.sub(r"\bblood\s*test appointment\b", "", appointments)
        match = re.search(r"\b(?:appointment|booking request)\b", appointments)
        if match:
            found.append((match.start(), "APPOINTMENT"))
        fields = DraftFields(patient_name=None, callback_id=None, preferred_day=None)
        name = re.search(r"\bDemo [A-Za-z][A-Za-z .'-]*", text)
        if name:
            value = re.split(
                r"\s+(?:and|callback|my callback|preferred|on)\b|[,;]", name.group(), maxsplit=1
            )[0].strip(" .")
            fields.patient_name = value
        callback = re.search(r"\bDEMO-[A-Z0-9]{4,24}\b", text)
        if callback:
            fields.callback_id = callback.group()
        day = re.search(r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", lowered)
        if day:
            fields.preferred_day = day.group().title()
        clear_fields = [
            key
            for label, key in [
                ("name", "patient_name"),
                ("callback", "callback_id"),
                ("day", "preferred_day"),
            ]
            if re.search(rf"\b(?:clear|remove) (?:my |the )?{label}\b", lowered)
        ]
        return IntentProposal.model_validate(
            {
                "intents": [intent for _, intent in sorted(found)],
                "fields": fields.model_dump(),
                "clear_fields": clear_fields,
                "query": "POLICY"
                if re.search(r"\b(?:opening|hours|fee|policy|procedure)\b", lowered)
                or re.match(r"(?:what|when|how|where|explain|tell me)\b", lowered)
                else "ADMIN"
                if found or any(fields.model_dump().values()) or clear_fields
                else "UNKNOWN",
            }
        ).model_dump()
