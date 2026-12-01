"""Local policy index operations and a fixture-only evaluation; never a clinical scorecard."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from .assets import load_practices
from .dialogue import DialogueEngine
from .dialogue_models import DialogueTurn
from .dialogue_store import MemoryDialogueStore
from .paths import repository_root
from .policy_index import INDEX_VERSION, publish
from .retrieval import MIN_COVERAGE, TOP_K, PolicyCatalog
from .retrieval_models import RetrievalScenario


def evaluate_retrieval(root: Path | None = None) -> dict[str, object]:
    root = root or repository_root()
    cases = [
        RetrievalScenario.model_validate(item)
        for item in json.loads(
            (root / "evaluations/fixtures/retrieval-v0.4.json").read_text(encoding="utf-8")
        )
    ]
    results = []
    # Isolated fixture catalog. This cannot activate the interactive demo's policies.
    with TemporaryDirectory(prefix="caregate-eval-") as temporary:
        index = Path(temporary)
        practices = load_practices(root)
        publish(root / "knowledge-base/handbooks", index, practices, activate=True)
        catalog = PolicyCatalog(index, practices)
        for case in cases:
            engine = DialogueEngine(MemoryDialogueStore(case.surgery_id), catalog=catalog)
            reply = engine.handle(
                DialogueTurn(turn_id=str(uuid4()), sequence=1, transcript=case.query)
            )
            sections = sorted(e.section_id for e in reply.evidence)
            leakage = any(e.surgery_id != case.surgery_id for e in reply.evidence)
            passed = (
                reply.action == case.action
                and sections == sorted(case.sections)
                and all(quote in reply.response_text for quote in case.contains)
                and not leakage
            )
            results.append(
                {
                    "id": case.id,
                    "passed": passed,
                    "action": reply.action,
                    "expected_action": case.action,
                    "sections": sections,
                    "tenant_leakage": leakage,
                    "evidence": [e.model_dump() for e in reply.evidence],
                    "retrieval": reply.retrieval.model_dump() if reply.retrieval else None,
                }
            )
    return {
        "kind": "synthetic-extractive-retrieval-regression",
        "version": "0.4.0",
        "index_version": INDEX_VERSION,
        "top_k": TOP_K,
        "min_query_coverage": MIN_COVERAGE,
        "clinical_validation": False,
        "live_model_evaluated": False,
        "total": len(results),
        "passed": sum(bool(r["passed"]) for r in results),
        "tenant_leakage_count": sum(bool(r["tenant_leakage"]) for r in results),
        "results": results,
    }


def add_retrieval_parsers(sub: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    root = repository_root()
    for command in ["index-policies", "policy-status", "rollback-policies", "evaluate-retrieval"]:
        parser = sub.add_parser(command)
        parser.add_argument("--synthetic-only", action="store_true")
        parser.add_argument("--index", type=Path, default=root / "knowledge-base/index")
        if command == "index-policies":
            parser.add_argument("--source", type=Path, default=root / "knowledge-base/handbooks")
            parser.add_argument(
                "--activate",
                action="store_true",
                help="Explicitly activate validated synthetic demo sources",
            )
        if command == "evaluate-retrieval":
            parser.add_argument("--output", type=Path)


def run_retrieval(args: argparse.Namespace) -> None:
    if not args.synthetic_only:
        raise SystemExit("Policy operations require --synthetic-only")
    practices = load_practices()
    try:
        if args.command == "index-policies":
            result: object = publish(args.source, args.index, practices, args.activate).model_dump()
        elif args.command == "policy-status":
            result = PolicyCatalog(args.index, practices)._manifest().model_dump()
        elif args.command == "rollback-policies":
            result = PolicyCatalog(args.index, practices).rollback().model_dump()
        else:
            report = evaluate_retrieval()
            output = json.dumps(report, indent=2) + "\n"
            if args.output:
                args.output.parent.mkdir(parents=True, exist_ok=True)
                args.output.write_text(output, encoding="utf-8")
            print(output)
            if report["passed"] != report["total"]:
                raise SystemExit(1)
            return
        print(json.dumps(result, indent=2))
    except (OSError, ValueError):
        raise SystemExit(
            "Policy operation failed validation or local I/O; active pointer unchanged."
        ) from None
