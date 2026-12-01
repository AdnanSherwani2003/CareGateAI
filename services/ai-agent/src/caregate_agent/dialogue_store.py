"""The engine has one atomic checkpoint boundary, backed by memory or the NestJS API."""

from copy import deepcopy
from dataclasses import dataclass, field
from math import isclose, isfinite
from typing import Protocol
from uuid import NAMESPACE_URL, uuid4, uuid5

from .backend import BackendClient, BackendError
from .contracts import CallCreate, CallState, DraftIntake
from .dialogue_models import CallDetail, DialogueCommit, DialogueSnapshot


def snapshots_match(saved: DialogueSnapshot, expected: DialogueSnapshot) -> bool:
    """Allow score serialization roundoff; every other persisted field must match exactly."""
    actual_trace, expected_trace = saved.last_reply.retrieval, expected.last_reply.retrieval
    if actual_trace is None or expected_trace is None:
        return saved == expected
    # A few floating-point ULPs, not a relevance tolerance. abs_tol=0 preserves zero/nonzero.
    # Coverage and outcomes remain exact because they encode retrieval support decisions.
    updates: dict[str, object] = {}
    for field_name in ("top_score", "semantic_score", "rrf_score"):
        actual_score, expected_score = (
            getattr(actual_trace, field_name),
            getattr(expected_trace, field_name),
        )
        if actual_score is None and expected_score is None:
            continue
        if actual_score is None or expected_score is None:
            return False
        if any(
            not isfinite(score) or (field_name != "semantic_score" and score < 0)
            for score in (actual_score, expected_score)
        ):
            return False
        if not isclose(actual_score, expected_score, rel_tol=1e-15, abs_tol=0.0):
            return False
        updates[field_name] = expected_score
    normalized_trace = actual_trace.model_copy(update=updates)
    normalized_reply = saved.last_reply.model_copy(update={"retrieval": normalized_trace})
    return saved.model_copy(update={"last_reply": normalized_reply}) == expected


@dataclass
class SessionData:
    call: CallState
    drafts: dict[str, DraftIntake] = field(default_factory=dict)
    snapshot: DialogueSnapshot | None = None
    completed: list[str] = field(default_factory=list)
    sequence: int = 0

    @classmethod
    def from_detail(cls, detail: CallDetail) -> "SessionData":
        for request in detail.requests:
            if request.call_id != detail.call_id or request.surgery_id != detail.surgery_id:
                raise BackendError("Mismatched stored request context")
        return cls(
            call=CallState.model_validate(
                detail.model_dump(exclude={"requests", "turns", "dialogue_state"})
            ),
            drafts={
                r.request_id: DraftIntake(request_id=r.request_id, intent=r.intent, fields=r.fields)
                for r in detail.requests
            },
            snapshot=detail.dialogue_state,
            completed=[
                r.request_id for r in detail.requests if r.status in {"SUBMITTED", "REVIEWED"}
            ],
            sequence=max(
                [t.sequence for t in detail.turns]
                + [detail.dialogue_state.last_sequence if detail.dialogue_state else 0]
            ),
        )


class DialogueStore(Protocol):
    durable: bool

    def load(self) -> SessionData: ...

    def commit(self, body: DialogueCommit) -> SessionData: ...


class MemoryDialogueStore:
    durable = False

    def __init__(self, surgery_id: str = "clinic_001") -> None:
        self.data = SessionData(
            CallState(
                call_id=str(uuid4()),
                surgery_id=surgery_id,
                revision=0,
                generation_id=str(uuid4()),
                status="ACTIVE",
                escalation_locked=False,
                recovery_consent=False,
            )
        )

    def load(self) -> SessionData:
        return deepcopy(self.data)

    def commit(self, body: DialogueCommit) -> SessionData:
        if (
            body.expected_revision != self.data.call.revision
            or body.generation_id != self.data.call.generation_id
        ):
            raise BackendError("Stale offline state")
        data = deepcopy(self.data)
        for draft in body.requests:
            data.drafts[draft.request_id] = draft.model_copy(deep=True)
        data.call.revision += 1
        data.call.status = body.status
        data.call.escalation_locked = body.escalation_locked
        data.snapshot = body.dialogue_state.model_copy(deep=True)
        data.completed = list(body.dialogue_state.completed_ids)
        data.sequence = body.turn.sequence
        self.data = data
        return self.load()


class BackendDialogueStore:
    durable = True

    def __init__(self, client: BackendClient, call_id: str) -> None:
        self.client, self.call_id = client, call_id

    @classmethod
    def start(cls, client: BackendClient, surgery_id: str) -> "BackendDialogueStore":
        call_id = str(uuid4())
        client.create_call(
            CallCreate(
                contract_version="0.2.0",
                surgery_id=surgery_id,
                call_id=call_id,
                generation_id=str(uuid4()),
                synthetic_only=True,
            ),
            str(uuid5(NAMESPACE_URL, f"caregate:{call_id}:create")),
        )
        return cls(client, call_id)

    def load(self) -> SessionData:
        return SessionData.from_detail(self.client.read_call(self.call_id))

    def claim(self) -> None:
        current = self.load()
        if current.call.status == "ENDED" or current.call.escalation_locked:
            return
        generation = str(uuid4())
        self.client.claim(self.call_id, current.call.revision, generation, str(uuid4()))

    def commit(self, body: DialogueCommit) -> SessionData:
        key = str(uuid5(NAMESPACE_URL, f"caregate:{self.call_id}:{body.turn.turn_id}:dialogue"))
        ack = self.client.commit_dialogue(self.call_id, body, key)
        if (
            not snapshots_match(ack.dialogue_state, body.dialogue_state)
            or ack.revision != body.expected_revision + 1
        ):
            raise BackendError("Mismatched dialogue acknowledgement")
        # Reload authoritative request statuses after the acknowledged atomic write.
        saved = self.load()
        if saved.call.generation_id != body.generation_id or saved.call.revision != ack.revision:
            raise BackendError("Worker replaced or call changed after acknowledgement")
        return saved
