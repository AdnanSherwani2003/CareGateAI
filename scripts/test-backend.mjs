import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const manager = process.env.npm_execpath;
if (!manager) throw new Error("Run this through pnpm test:backend");
const env = {
  ...process.env,
  CAREGATE_MODE: "mock",
  DATABASE_MIGRATION_URL: "mysql://root:caregate_test_root_only@127.0.0.1:3308/caregate_test",
  DATABASE_URL: "mysql://caregate_app:caregate_test_runtime_only@127.0.0.1:3308/caregate_test",
  TEST_DATABASE_ADMIN_URL: "mysql://root:caregate_test_root_only@127.0.0.1:3308/caregate_test",
  MYSQL_APP_PASSWORD: "caregate_test_runtime_only",
  DEMO_SEED_PASSWORD: "CareGate-local-demo-only!1",
};
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.error || result.status !== 0)
    throw new Error(`Backend check step failed: ${args[0] ?? command}`);
}
const pnpm = (...args) => run(process.execPath, [manager, ...args]);
try {
  run("docker", [
    "compose",
    "-f",
    "compose.test.yaml",
    "up",
    "-d",
    "--wait",
    "--wait-timeout",
    "180",
  ]);
  pnpm("--filter", "@caregate/contracts", "build");
  pnpm("--filter", "@caregate/api", "build");
  pnpm("--filter", "@caregate/api", "db:deploy");
  pnpm("--filter", "@caregate/api", "db:provision");
  pnpm("--filter", "@caregate/api", "db:seed");
  run(process.execPath, [
    "--experimental-vm-modules",
    "node_modules/jest/bin/jest.js",
    "--runInBand",
    "--config",
    "apps/api/jest.integration.config.cjs",
    ...(process.argv.includes("--coverage")
      ? [
          "--coverage",
          "--coverageProvider=babel",
          "--coverageDirectory=../../evaluations/reports/api-coverage",
          "--collectCoverageFrom=dist/recovery/recovery.logic.js",
          "--collectCoverageFrom=dist/workflow/workflow.service.js",
          "--collectCoverageFrom=dist/workflow/patients.logic.js",
        ]
      : []),
  ]);
  if (process.argv.includes("--coverage"))
    run(process.execPath, ["scripts/check-api-coverage.mjs"]);
} finally {
  // Preserve test data for inspection; never operate on the demo database or delete volumes.
  spawnSync("docker", ["compose", "-f", "compose.test.yaml", "stop"], {
    cwd: root,
    env,
    stdio: "inherit",
  });
}
