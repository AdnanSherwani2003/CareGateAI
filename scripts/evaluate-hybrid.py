"""Offline real-embedding regression; optional recording to the local staff console."""

import argparse
import json
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, uuid4, uuid5

from caregate_agent.assets import load_practices
from caregate_agent.console_models import EvaluationRecord
from caregate_agent.dialogue import DialogueEngine
from caregate_agent.dialogue_models import DialogueTurn
from caregate_agent.dialogue_store import MemoryDialogueStore
from caregate_agent.hybrid import HybridCatalog, local_encoder
from caregate_agent.paths import repository_root
from caregate_agent.policy_index import digest, publish
from caregate_agent.retrieval_models import RetrievalScenario

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--synthetic-only", action="store_true", required=True)
parser.add_argument("--record-backend", action="store_true")
parser.add_argument("--output", type=Path, default=Path("evaluations/reports/hybrid-results.json"))
args = parser.parse_args()
root, encoder = repository_root(), local_encoder()
cases = [
    RetrievalScenario.model_validate(row)
    for row in json.loads((root / "evaluations/fixtures/retrieval-v0.4.json").read_text())
]
results = []
with TemporaryDirectory(prefix="caregate-hybrid-") as temp:
    index = Path(temp)
    practices = load_practices()
    publish(root / "knowledge-base/handbooks", index, practices, activate=True)
    catalog = HybridCatalog(index, practices, encoder)
    for case in cases:
        engine = DialogueEngine(MemoryDialogueStore(case.surgery_id), catalog=catalog)
        reply = engine.handle(DialogueTurn(turn_id=str(uuid4()), sequence=1, transcript=case.query))
        leaked = any(e.surgery_id != case.surgery_id for e in reply.evidence)
        passed = (
            reply.action == case.action
            and sorted(e.section_id for e in reply.evidence) == sorted(case.sections)
            and all(t in reply.response_text for t in case.contains)
            and not leaked
        )
        results.append(
            {
                "id": case.id,
                "surgery_id": case.surgery_id,
                "passed": passed,
                "tenant_leakage": leaked,
                "actual": reply.action,
                "ranking": reply.retrieval.ranking if reply.retrieval else None,
            }
        )
report = {
    "kind": "hybrid-regression",
    "runner_version": "hybrid-0.6.0",
    "fixture_version": "retrieval-v0.4",
    "model_id": encoder.model_id,
    "clinical_validation": False,
    "samples": len(results),
    "passed": sum(bool(r["passed"]) for r in results),
    "results": results,
}
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
if args.record_backend:
    groups: dict[str, list[dict[str, object]]] = defaultdict(list)
    for result in results:
        groups[str(result["surgery_id"])].append(result)
    for tenant, rows in groups.items():
        body = EvaluationRecord(
            contract_version="0.6.0",
            run_id=str(
                uuid5(
                    NAMESPACE_URL,
                    "caregate-eval:" + digest({"model": encoder.model_id, "rows": rows}),
                )
            ),
            surgery_id=tenant,
            fixture_version="retrieval-v0.4",
            runner_version="hybrid-0.6.0",
            model_id=encoder.model_id,
            samples=len(rows),
            passed=sum(bool(r["passed"]) for r in rows),
            clinical_validation=False,
        )
        request = Request(
            "http://127.0.0.1:3001/api/console/evaluations",
            data=body.model_dump_json().encode(),
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer caregate-worker-{tenant}-local-demo-only",
            },
        )
        with urlopen(request, timeout=10) as response:
            ack = json.load(response)
            if ack.get("run_id") != body.run_id or ack.get("recorded") is not True:
                raise ValueError("Evaluation acknowledgement mismatch")
print(json.dumps({k: v for k, v in report.items() if k != "results"}))
if report["passed"] != report["samples"]:
    raise SystemExit(1)
