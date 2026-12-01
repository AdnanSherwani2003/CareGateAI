import json
from pathlib import Path

import numpy as np
import pytest
from numpy.typing import NDArray

from caregate_agent.assets import load_practices
from caregate_agent.hybrid import HybridCatalog, HybridPracticeIndex, reciprocal_rank_fusion
from caregate_agent.paths import repository_root
from caregate_agent.policy_index import publish
from caregate_agent.retrieval import PolicyCatalog
from caregate_agent.retrieval_models import RetrievalScenario


class TestEncoder:
    __test__ = False
    model_id = "test-only-vectors"

    def __init__(self) -> None:
        self.batches: list[list[str]] = []

    def encode(self, texts: list[str]) -> NDArray[np.float64]:
        self.batches.append(list(texts))
        vectors = np.zeros((len(texts), 384))
        vectors[:, 0] = 1
        return vectors


def test_rrf_is_deterministic_and_rejects_duplicate_rank_ids() -> None:
    fused = reciprocal_rank_fusion([["a", "b"], ["b", "a"]])
    assert fused[0][0] == "a"
    assert fused[0][1] == fused[1][1]
    with pytest.raises(ValueError):
        reciprocal_rank_fusion([["a", "a"]])


@pytest.fixture
def catalogs(tmp_path: Path) -> tuple[HybridCatalog, PolicyCatalog, TestEncoder]:
    practices = load_practices()
    publish(repository_root() / "knowledge-base/handbooks", tmp_path, practices, True)
    encoder = TestEncoder()
    return HybridCatalog(tmp_path, practices, encoder), PolicyCatalog(tmp_path, practices), encoder


CASES = [
    RetrievalScenario.model_validate(row)
    for row in json.loads(
        (repository_root() / "evaluations/fixtures/retrieval-v0.4.json").read_text()
    )
]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c.id)
def test_fusion_cannot_weaken_evidence_and_missing_qualifier_guards(
    catalogs: tuple[HybridCatalog, PolicyCatalog, TestEncoder], case: RetrievalScenario
) -> None:
    hybrid, baseline, _ = catalogs
    pin = hybrid.pin(case.surgery_id)
    actual, expected = (
        hybrid.retrieve(case.surgery_id, pin, case.query),
        baseline.retrieve(case.surgery_id, pin, case.query),
    )
    assert actual.evidence == expected.evidence
    assert actual.trace.outcome == expected.trace.outcome
    assert actual.trace.ranking == "hybrid-rrf"
    assert all(e.surgery_id == case.surgery_id for e in actual.evidence)


def test_tenant_is_resolved_before_encoding_and_foreign_pin_never_encodes(
    catalogs: tuple[HybridCatalog, PolicyCatalog, TestEncoder],
) -> None:
    hybrid, _, encoder = catalogs
    pin = hybrid.pin("clinic_001")
    hybrid.retrieve("clinic_002", pin, "opening hours")
    assert encoder.batches == []
    hybrid.retrieve("clinic_001", pin, "opening hours")
    assert len(encoder.batches[0]) == 5
    assert not any(
        "Willow" in text or "Cedar" in text for batch in encoder.batches for text in batch
    )


def test_ranker_failure_retains_verified_baseline_and_tampered_snapshot_fails_closed(
    catalogs: tuple[HybridCatalog, PolicyCatalog, TestEncoder],
) -> None:
    hybrid, baseline, encoder = catalogs
    pin = hybrid.pin("clinic_001")
    assert pin

    def unavailable(texts: list[str]) -> NDArray[np.float64]:
        raise ValueError("test model unavailable")

    encoder.encode = unavailable  # type: ignore[method-assign]
    result = hybrid.retrieve("clinic_001", pin, "opening hours")
    assert result.evidence == baseline.retrieve("clinic_001", pin, "opening hours").evidence
    assert result.trace.ranking == "bm25"
    path = hybrid.root / "snapshots" / f"{pin.snapshot_id}.json"
    path.write_text(path.read_text().replace("08:00", "09:00"))
    assert hybrid.retrieve("clinic_001", pin, "opening hours").trace.outcome == "UNAVAILABLE"


def test_invalid_vectors_are_rejected(
    catalogs: tuple[HybridCatalog, PolicyCatalog, TestEncoder],
) -> None:
    hybrid, _, encoder = catalogs
    pin = hybrid.pin("clinic_001")
    assert pin

    def malformed(texts: list[str]) -> NDArray[np.float64]:
        return np.full((len(texts), 384), np.nan)

    encoder.encode = malformed  # type: ignore[method-assign]
    with pytest.raises(ValueError):
        HybridPracticeIndex(hybrid.snapshot(pin), encoder)
