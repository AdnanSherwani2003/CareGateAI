"""Run offline release evaluation after building and running evaluate-recovery.mjs."""

import argparse
import json
from pathlib import Path

from caregate_agent.release_eval import evaluate_release

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--synthetic-only", action="store_true", required=True)
parser.add_argument("--ranking", choices=["bm25", "hybrid"], default="bm25")
parser.add_argument("--output", type=Path, default=Path("evaluations/reports/release-results.json"))
args = parser.parse_args()
report = evaluate_release(
    Path("evaluations/fixtures/release-v0.7.json"),
    Path("evaluations/reports/recovery-offline.json"),
    ranking=args.ranking,
)
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(
    json.dumps(
        {key: value for key, value in report.items() if key not in {"results", "source_sha256"}}
    )
)
raise SystemExit(0 if report["passed"] == report["samples"] else 1)
