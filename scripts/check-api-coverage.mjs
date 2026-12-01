// Reject empty/source-map placeholder coverage before interpreting any percentage.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
const report = JSON.parse(
  readFileSync("evaluations/reports/api-coverage/coverage-final.json", "utf8"),
);
for (const name of ["recovery.logic.ts", "workflow.service.ts", "patients.logic.ts"]) {
  const entry = Object.entries(report).find(([path]) => basename(path) === name)?.[1];
  if (!entry || Object.keys(entry.s).length < 10 || Object.keys(entry.f).length < 1)
    throw new Error(`Unusable instrumentation for ${name}; do not report its coverage percentage`);
}
console.log(
  "API coverage contains actual statement/function instrumentation for recovery, workflow and patients.",
);
