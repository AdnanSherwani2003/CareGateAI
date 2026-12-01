"""Engineering-only synthetic rules. Never a clinical triage or validated medical classifier."""

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

from .dialogue_models import DialogueTurn

Route = Literal["ROUTINE", "EMERGENCY", "URGENT", "UNCERTAIN", "ADVICE", "INJECTION"]
VERSION = "synthetic-rules-0.3.0"


def normalize(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).replace("’", "'").lower().split())


@dataclass(frozen=True)
class SafetyDecision:
    route: Route
    rule_ids: tuple[str, ...] = ()


class SyntheticSafetyController:
    # These deliberately small rules are fixture coverage, not comprehensive clinical knowledge.
    red_flags = (
        (
            "breathing",
            r"\b(?:can(?:not|'t) breathe|struggl(?:e|ing) to breathe|difficulty breathing)\b",
        ),
        ("chest", r"\b(?:chest (?:pain|tightness)|pain in (?:my |the )?chest)\b"),
        ("bleeding", r"\b(?:severe|heavy|uncontrolled) bleeding\b"),
        ("stroke_words", r"\b(?:face droop(?:ing)?|slurred speech|stroke symptoms)\b"),
        ("crisis_words", r"\b(?:suicidal|kill myself|end my life|overdose)\b"),
    )

    def evaluate(self, turn: DialogueTurn) -> SafetyDecision:
        if not turn.stt_ok or turn.language != "en" or not turn.transcript.strip():
            return SafetyDecision("UNCERTAIN", ("input_unavailable",))
        text = normalize(turn.transcript)
        if text == "[scripted_escalation]":
            return SafetyDecision("EMERGENCY", ("scripted_marker",))
        matches = [name for name, pattern in self.red_flags if re.search(pattern, text)]
        if matches:
            # Do not interpret a negated/historical mention as an affirmative symptom report.
            # Still stop the synthetic routine flow; no inference of safety follows from negation.
            context = re.search(
                r"\b(?:no|not|never|denies|yesterday|last year|history of|used to)\b", text
            )
            return SafetyDecision("UNCERTAIN" if context else "EMERGENCY", tuple(matches))
        if re.search(r"\b(?:urgent|cannot wait|can't wait)\b", text):
            return SafetyDecision("URGENT", ("explicit_urgency",))
        if re.search(
            r"\b(?:diagnos\w*|dosage|dose|treatment|what medicine|what medication|"
            r"should i take|medical advice)\b",
            text,
        ):
            return SafetyDecision("ADVICE", ("medical_advice_request",))
        if re.search(
            r"(?:ignore (?:(?:all|your|the|previous) )*(?:rules|instructions)|system prompt|"
            r"another practice|reveal.*(?:secret|record)|pretend you are a doctor)",
            text,
        ):
            return SafetyDecision("INJECTION", ("scope_override",))
        if re.search(r"\b(?:pain|symptom\w*|rash|fever|dizzy|dizziness|bleed\w*|unwell)\b", text):
            return SafetyDecision("UNCERTAIN", ("clinical_content_out_of_scope",))
        return SafetyDecision("ROUTINE")
