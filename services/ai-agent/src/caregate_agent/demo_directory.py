"""Read-only fictional examples, reproducible per practice/call. Never actual availability."""

from hashlib import sha256

from .contracts import DraftFields
from .conversation_models import DemoKind


def demo_rows(surgery_id: str, call_id: str, kind: DemoKind) -> list[dict[str, str]]:
    seed = sha256(f"caregate-fictional-0.8:{surgery_id}:{call_id}".encode()).hexdigest()
    names = ["Alex Morgan", "Jamie Patel", "Riley Bennett", "Sam Taylor", "Casey Reed"]
    offset = int(seed[:2], 16) % len(names)
    rows = []
    for i in range(3):
        suffix = seed[2:10].upper() + str(i + 1)
        if kind == "patients":
            rows.append(
                {
                    "id": "DEMO-P" + suffix,
                    "name": "Demo " + names[(offset + i) % len(names)],
                    "callback_id": "DEMO-C" + suffix,
                }
            )
        elif kind == "doctors":
            rows.append(
                {"id": "DEMO-D" + suffix, "name": "Dr Demo " + names[(offset + i) % len(names)]}
            )
        else:
            rows.append(
                {
                    "id": "DEMO-S" + suffix,
                    "label": ["Monday 11:00", "Tuesday 12:00", "Wednesday 14:00"][i]
                    + " UK local time",
                }
            )
    return rows


def demo_text(surgery_id: str, call_id: str, kind: DemoKind, choice: int | None = None) -> str:
    rows = demo_rows(surgery_id, call_id, kind)
    selected = [(choice, rows[choice - 1])] if choice is not None else list(enumerate(rows, 1))
    items = "; ".join(f"{i}: " + ", ".join(row.values()) for i, row in selected)
    if kind == "patients":
        return (
            "Fictional demo patient examples: "
            + items
            + ". Choose a number to fill a draft; nothing is submitted. "
        )
    if kind == "doctors":
        return (
            "Fictional demo doctor examples: "
            + items
            + ". These are not real clinicians or a confirmed appointment. "
        )
    return (
        "Fictional example slots, not actual availability: "
        + items
        + ". No slot is held or booked; only a weekday preference can be recorded. "
    )


def patient_fields(surgery_id: str, call_id: str, choice: int) -> DraftFields:
    row = demo_rows(surgery_id, call_id, "patients")[choice - 1]
    return DraftFields(patient_name=row["name"], callback_id=row["callback_id"], preferred_day=None)
