import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { contractValidator } from "../packages/contracts/dist/index.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const scenarios = JSON.parse(
  await readFile(resolve(root, "evaluations/fixtures/mock-scenarios.json"), "utf8"),
);
const validate = contractValidator("MockScenario");
for (const scenario of scenarios) {
  if (!validate(scenario))
    throw new Error(`${scenario.scenario_id}: ${JSON.stringify(validate.errors)}`);
}
console.log(`TypeScript accepts ${scenarios.length} canonical mock fixtures.`);
