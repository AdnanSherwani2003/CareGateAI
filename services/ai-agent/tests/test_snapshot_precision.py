"""Persistence round trips may change score telemetry, never retrieval evidence or decisions."""

from math import nextafter
from pathlib import Path
from unittest.mock import MagicMock
from uuid import uuid4

import pytest

from caregate_agent.assets import load_practices
from caregate_agent.backend import BackendClient
from caregate_agent.dialogue import DialogueEngine
from caregate_agent.dialogue_models import (
    CallDetail,
    DialogueAck,
    DialogueCommit,
    DialogueSnapshot,
    DialogueTurn,
)
from caregate_agent.dialogue_store import BackendDialogueStore, MemoryDialogueStore, snapshots_match
from caregate_agent.paths import repository_root
from caregate_agent.policy_index import publish
from caregate_agent.retrieval import PolicyCatalog


@pytest.fixture
def catalog(tmp_path: Path) -> PolicyCatalog:
    practices = load_practices()
    publish(repository_root() / "knowledge-base/handbooks", tmp_path, practices, activate=True)
    return PolicyCatalog(tmp_path, practices)


@pytest.mark.parametrize("stage", ["ack", "reload", "both"])
@pytest.mark.parametrize("change", ["roundoff", "score", "citation", "coverage"])
def test_score_roundoff_does_not_fail_acknowledged_policy_turn(
    catalog: PolicyCatalog, stage: str, change: str
) -> None:
    call = MemoryDialogueStore().load().call
    client = MagicMock(spec=BackendClient)
    client.read_call.return_value = CallDetail(
        **call.model_dump(), dialogue_state=None, requests=[], turns=[]
    )
    submitted: list[DialogueCommit] = []

    def commit(call_id: str, body: DialogueCommit, key: str) -> DialogueAck:
        assert call_id == call.call_id
        submitted.append(body.model_copy(deep=True))
        acknowledged = body.dialogue_state.model_copy(deep=True)
        reloaded = body.dialogue_state.model_copy(deep=True)
        for snapshot, roundoff in [(acknowledged, stage != "reload"), (reloaded, stage != "ack")]:
            trace = snapshot.last_reply.retrieval
            assert trace is not None
            if roundoff:
                if change == "roundoff":
                    trace.top_score = nextafter(trace.top_score, 0.0)
                elif change == "score":
                    trace.top_score += 1e-6
                elif change == "citation":
                    snapshot.last_reply.evidence[0].content_hash = "0" * 64
                else:
                    trace.query_coverage = nextafter(trace.query_coverage, 0.0)
        state = {**call.model_dump(), "revision": body.expected_revision + 1}
        client.read_call.return_value = CallDetail(
            **state, dialogue_state=reloaded, requests=[], turns=[]
        )
        return DialogueAck(**state, dialogue_state=acknowledged)

    client.commit_dialogue.side_effect = commit
    engine = DialogueEngine(BackendDialogueStore(client, call.call_id), catalog=catalog)
    reply = engine.handle(
        DialogueTurn(turn_id=str(uuid4()), sequence=1, transcript="opening hours")
    )

    if change != "roundoff":
        assert reply.action == "ERROR" and engine.failed
        return
    assert reply.action == "ANSWER"
    assert reply.durable and not engine.failed
    assert engine.session.snapshot is not None
    assert (
        engine.session.snapshot.last_reply.evidence
        == submitted[0].dialogue_state.last_reply.evidence
    )
    assert engine.session.snapshot.policy_pin == submitted[0].dialogue_state.policy_pin
    client.commit_dialogue.assert_called_once()


@pytest.fixture
def expected_snapshot(catalog: PolicyCatalog) -> DialogueSnapshot:
    engine = DialogueEngine(MemoryDialogueStore(), catalog=catalog)
    engine.handle(DialogueTurn(turn_id=str(uuid4()), sequence=1, transcript="opening hours"))
    assert engine.session.snapshot is not None
    snapshot = engine.session.snapshot.model_copy(deep=True)
    assert snapshot.last_reply.retrieval is not None
    snapshot.last_reply.retrieval.top_score = 3.8722102696244107
    return snapshot


def test_observed_mysql_score_roundtrip_matches_without_mutating_models(
    expected_snapshot: DialogueSnapshot,
) -> None:
    observed = expected_snapshot.model_copy(deep=True)
    assert observed.last_reply.retrieval is not None
    assert expected_snapshot.last_reply.retrieval is not None
    observed.last_reply.retrieval.top_score = 3.8722102696244103
    assert observed != expected_snapshot
    assert snapshots_match(observed, expected_snapshot)
    assert snapshots_match(expected_snapshot, observed)
    assert observed.last_reply.retrieval.top_score == 3.8722102696244103
    assert expected_snapshot.last_reply.retrieval.top_score == 3.8722102696244107


@pytest.mark.parametrize("field", ["semantic_score", "rrf_score"])
@pytest.mark.parametrize("change", ["roundoff", "meaningful", "missing"])
def test_hybrid_scores_only_allow_serialization_roundoff(
    expected_snapshot: DialogueSnapshot, field: str, change: str
) -> None:
    trace = expected_snapshot.last_reply.retrieval
    assert trace
    setattr(trace, field, 0.8 if field == "semantic_score" else 0.03)
    observed = expected_snapshot.model_copy(deep=True)
    assert observed.last_reply.retrieval
    score = getattr(trace, field)
    setattr(
        observed.last_reply.retrieval,
        field,
        nextafter(score, 0)
        if change == "roundoff"
        else score + 1e-6
        if change == "meaningful"
        else None,
    )
    assert snapshots_match(observed, expected_snapshot) == (change == "roundoff")


@pytest.mark.parametrize(
    "field",
    [
        "tenant",
        "pin",
        "chunk",
        "passage",
        "version",
        "decision",
        "count",
        "reply",
        "input",
        "timing",
    ],
)
def test_roundoff_tolerance_does_not_hide_integrity_changes(
    expected_snapshot: DialogueSnapshot, field: str
) -> None:
    changed = expected_snapshot.model_copy(deep=True)
    trace = changed.last_reply.retrieval
    assert trace is not None and changed.policy_pin is not None
    trace.top_score = nextafter(trace.top_score, 0.0)
    if field == "tenant":
        changed.last_reply.evidence[0].surgery_id = "clinic_002"
    elif field == "pin":
        changed.policy_pin.snapshot_id = "0" * 64
    elif field == "chunk":
        changed.last_reply.evidence[0].chunk_id = "0" * 64
    elif field == "passage":
        changed.last_reply.evidence[0].passage = "Unsupported policy text"
    elif field == "version":
        changed.last_reply.evidence[0].version = "9.9.9"
    elif field == "decision":
        trace.outcome = "NO_SUPPORT"
    elif field == "count":
        trace.candidate_count += 1
    elif field == "reply":
        changed.last_reply.response_text = "Unsupported answer"
    elif field == "input":
        changed.input_hash = "0" * 64
    else:
        trace.elapsed_ms = nextafter(trace.elapsed_ms, float("inf"))
    assert not snapshots_match(changed, expected_snapshot)


@pytest.mark.parametrize(
    "score", [float("nan"), float("inf"), float("-inf"), -1.0, 3.8722102696254107]
)
def test_invalid_or_materially_different_scores_are_rejected(
    expected_snapshot: DialogueSnapshot, score: float
) -> None:
    changed = expected_snapshot.model_copy(deep=True)
    assert changed.last_reply.retrieval is not None
    changed.last_reply.retrieval.top_score = score
    assert not snapshots_match(changed, expected_snapshot)


def test_zero_score_and_missing_trace_are_not_approximately_equal(
    expected_snapshot: DialogueSnapshot,
) -> None:
    zero = expected_snapshot.model_copy(deep=True)
    tiny = expected_snapshot.model_copy(deep=True)
    assert zero.last_reply.retrieval is not None and tiny.last_reply.retrieval is not None
    zero.last_reply.retrieval.top_score = 0.0
    tiny.last_reply.retrieval.top_score = nextafter(0.0, 1.0)
    assert not snapshots_match(zero, tiny)
    missing = expected_snapshot.model_copy(deep=True)
    missing.last_reply.retrieval = None
    assert not snapshots_match(missing, expected_snapshot)
    assert not snapshots_match(expected_snapshot, missing)
    assert snapshots_match(missing, missing.model_copy(deep=True))
