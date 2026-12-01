"""Validate seeded synthetic assets and their cross-file references."""

import json
from pathlib import Path

from .contracts import Handbook, MockScenario, Practice
from .paths import repository_root


def load_practices(root: Path | None = None) -> list[Practice]:
    root = root or repository_root()
    raw = json.loads((root / "knowledge-base/practices.json").read_text(encoding="utf-8"))
    practices = [Practice.model_validate(item) for item in raw]
    if len({p.surgery_id for p in practices}) != len(practices):
        raise ValueError("Duplicate practice ID")
    return practices


def load_handbooks(root: Path | None = None) -> list[Handbook]:
    root = root or repository_root()
    return [
        Handbook.model_validate_json(path.read_text(encoding="utf-8"))
        for path in sorted((root / "knowledge-base/handbooks").glob("*.json"))
    ]


def load_scenarios(root: Path | None = None) -> list[MockScenario]:
    root = root or repository_root()
    raw = json.loads(
        (root / "evaluations/fixtures/mock-scenarios.json").read_text(encoding="utf-8")
    )
    return [MockScenario.model_validate(item) for item in raw]


def check_assets(root: Path | None = None) -> tuple[int, int]:
    practices = load_practices(root)
    handbooks = load_handbooks(root)
    scenarios = load_scenarios(root)
    practice_ids = {p.surgery_id for p in practices}
    if len(practices) != 3 or {h.surgery_id for h in handbooks} != practice_ids:
        raise ValueError("Exactly three fictional practices must have handbooks")
    references = set()
    for handbook in handbooks:
        sections = [s.section_id for s in handbook.sections]
        if len(set(sections)) != len(sections):
            raise ValueError("Duplicate handbook section")
        for section in handbook.sections:
            references.add(
                (handbook.surgery_id, handbook.document_id, handbook.version, section.section_id)
            )
    if not scenarios or len({s.scenario_id for s in scenarios}) != len(scenarios):
        raise ValueError("Empty or duplicate scenario set")
    routes: set[tuple[str, str]] = set()
    for scenario in scenarios:
        request, response = scenario.input, scenario.expected
        route = (request.surgery_id, request.transcript)
        if route in routes:
            raise ValueError("Ambiguous mock scenario route")
        routes.add(route)
        if request.surgery_id not in practice_ids:
            raise ValueError("Unknown fixture practice")
        for field in ("call_id", "turn_id", "generation_id", "surgery_id"):
            if getattr(request, field) != getattr(response, field):
                raise ValueError(f"Mismatched response {field}")
        for evidence in response.evidence:
            ref = (evidence.surgery_id, evidence.document_id, evidence.version, evidence.section_id)
            if evidence.surgery_id != request.surgery_id or ref not in references:
                raise ValueError("Invalid or cross-practice evidence")
    return len(practices), len(scenarios)
