// Explicit operator fixture: actual text engine/API writes, no speech or external delivery.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
const require = createRequire(new URL("../apps/api/package.json", import.meta.url));
require("reflect-metadata");
const { DatabaseService } = await import("../apps/api/dist/database/database.service.js");
const { WorkflowService } = await import("../apps/api/dist/workflow/workflow.service.js");

if (!process.argv.includes("--synthetic-only")) throw new Error("Require --synthetic-only");
process.env.DATABASE_URL ??=
  "mysql://caregate_app:caregate_runtime_local_only@127.0.0.1:3307/caregate";
if (new URL(process.env.DATABASE_URL).pathname !== "/caregate")
  throw new Error("Demo database required");
const root = fileURLToPath(new URL("../", import.meta.url));
const database = new DatabaseService();
await database.onModuleInit();
const workflow = new WorkflowService(database);
const limits = {
  session_seconds: 600,
  max_turns: 100,
  processing_timeout_seconds: 30,
  silence_timeout_seconds: 60,
  reconnect_grace_seconds: 15,
};
let created = 0;
try {
  await mkdir(new URL("../tmp/", import.meta.url), { recursive: true });
  for (let practice = 1; practice <= 3; practice++) {
    const tenant = `clinic_00${practice}`;
    for (const [scenario, script, reason] of [
      [1, "appointment\nDemo Alex\nDEMO-CONSOLE01\nyes\nopening hours\n", "CALLER_ENDED"],
      [2, "blood test\nDemo Jamie\nDEMO-CONSOLE02\n", "DISCONNECTED"],
      [3, "[scripted_escalation]\n", "DISCONNECTED"],
    ]) {
      const id = `00000000-0000-4000-8000-0000000060${practice}${scenario}`;
      const existing = await database.db.voiceSession.findUnique({ where: { id } });
      if (existing?.endedReason) continue;
      if (existing)
        throw new Error("A previous console fixture is incomplete; inspect it before retrying");
      await workflow.openVoice(
        {
          contract_version: "0.5.0",
          session_id: id,
          surgery_id: tenant,
          resume_token: "S".repeat(43),
          synthetic_only: true,
          recovery_consent: scenario === 2,
        },
        limits,
      );
      const path = new URL(`../tmp/console-${practice}-${scenario}.txt`, import.meta.url);
      await writeFile(path, script);
      const python =
        process.platform === "win32"
          ? "services/ai-agent/.venv/Scripts/python.exe"
          : "services/ai-agent/.venv/bin/python";
      const result = spawnSync(
        python,
        [
          "-B",
          "-m",
          "caregate_agent.cli",
          "chat",
          "--synthetic-only",
          "--backend",
          "--json",
          "--surgery",
          tenant,
          "--resume",
          id,
          "--script",
          fileURLToPath(path),
        ],
        {
          cwd: root,
          encoding: "utf8",
          env: {
            ...process.env,
            CAREGATE_WORKER_TOKEN: `caregate-worker-${tenant}-local-demo-only`,
          },
          timeout: 30000,
        },
      );
      if (result.status !== 0 || result.stdout.includes('"action": "ERROR"'))
        throw new Error("Synthetic text seed failed; inspect local API readiness");
      await workflow.finishVoice(
        { kind: "worker", id: "00000000-0000-4000-8000-000000000006", surgeryId: tenant },
        id,
        reason,
        randomUUID(),
      );
      created++;
    }
  }
  console.log(JSON.stringify({ created, practices: 3, real_delivery: false, speech_requests: 0 }));
} finally {
  await database.onModuleDestroy();
}
