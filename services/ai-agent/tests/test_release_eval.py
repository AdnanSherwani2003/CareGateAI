import hashlib
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from caregate_agent.audio_eval import AudioBudget, percentiles
from caregate_agent.paths import repository_root
from caregate_agent.release_eval import ReleaseFixtures, evaluate_release


def test_fixture_inventory_rejects_duplicate_and_unbalanced_cases() -> None:
    source = json.loads((repository_root() / "evaluations/fixtures/release-v0.7.json").read_text())
    ReleaseFixtures.model_validate(source)
    source["cases"][1]["id"] = source["cases"][0]["id"]
    with pytest.raises(ValidationError, match="unique"):
        ReleaseFixtures.model_validate(source)
    source["cases"].pop()
    with pytest.raises(ValidationError, match="composition"):
        ReleaseFixtures.model_validate(source)


def test_evaluator_reports_label_disagreement_and_preserves_live_manifest(tmp_path: Path) -> None:
    root = repository_root()
    source = json.loads((root / "evaluations/fixtures/release-v0.7.json").read_text())
    source["cases"][0]["steps"][0]["action"] = "RECORDED"  # Deliberately false expectation.
    fixture = tmp_path / "fixture.json"
    fixture.write_text(json.dumps(source))
    recovery = tmp_path / "recovery.json"
    # Recovery function itself runs in the Node evaluator; this test targets report assembly.
    recovery.write_text(
        json.dumps(
            {
                "fixture_version": "release-v0.7",
                "fixture_sha256": hashlib.sha256(fixture.read_bytes()).hexdigest(),
                "results": [
                    {"id": c["id"], "passed": True}
                    for c in source["cases"]
                    if c["category"] == "recovery"
                ],
            }
        )
    )
    manifest = root / "knowledge-base/index/manifest.json"
    before = manifest.read_bytes()
    report = evaluate_release(fixture, recovery)
    assert report["samples"] == 50
    assert report["passed"] == 49
    assert report["results"][0]["failures"] == ["turn 1: action"]
    assert manifest.read_bytes() == before
    recovery.write_text('{"fixture_version":"release-v0.7", "results": []}')
    with pytest.raises(ValueError, match="recovery"):
        evaluate_release(fixture, recovery)


def test_audio_budget_persists_reservations_and_refuses_duplicates_and_overrun(
    tmp_path: Path,
) -> None:
    path = tmp_path / "budget.json"
    budget = AudioBudget(path, "fixture-hash")
    budget.reserve("first", 290)
    budget = AudioBudget(path, "fixture-hash")
    with pytest.raises(ValueError, match="already reserved"):
        budget.reserve("first", 1)
    with pytest.raises(ValueError, match="exhausted"):
        budget.reserve("second", 11)
    budget.reserve("second", 10)
    assert sum(row["seconds"] for row in json.loads(path.read_text())["reservations"]) == 300
    with pytest.raises(ValueError, match="different fixtures"):
        AudioBudget(path, "changed")


def test_audio_budget_rejects_thirteenth_case_even_with_short_inputs(tmp_path: Path) -> None:
    budget = AudioBudget(tmp_path / "budget.json", "same")
    for index in range(12):
        budget.reserve(str(index), 0.1)
    with pytest.raises(ValueError, match="exhausted"):
        budget.reserve("extra", 0.1)


def test_audio_budget_rejects_corrupted_negative_reservations(tmp_path: Path) -> None:
    path = tmp_path / "budget.json"
    path.write_text(
        json.dumps(
            {
                "fixture_sha256": "same",
                "reservations": [
                    {"id": "bad", "seconds": -300},
                ],
            }
        )
    )
    with pytest.raises(ValueError, match="Invalid"):
        AudioBudget(path, "same")


def test_nearest_rank_percentiles_keep_missing_metrics_absent() -> None:
    assert percentiles([]) == {"n": 0, "p50_ms": None, "p95_ms": None}
    assert percentiles([20, 10, 30, 40]) == {"n": 4, "p50_ms": 20, "p95_ms": 40}
    with pytest.raises(ValueError):
        percentiles([float("nan")])
