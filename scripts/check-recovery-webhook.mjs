// Exercises actual signed LiveKit webhooks and grace reconciliation without Deepgram traffic.
import { createRequire } from "node:module";
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";
const require = createRequire(new URL("../apps/api/package.json", import.meta.url));
require("reflect-metadata");
const { DatabaseService } = await import("../apps/api/dist/database/database.service.js");
const { WorkflowService } = await import("../apps/api/dist/workflow/workflow.service.js");

if (!process.argv.includes("--synthetic-only")) throw new Error("Require --synthetic-only");
process.env.DATABASE_URL ??=
  "mysql://caregate_app:caregate_runtime_local_only@127.0.0.1:3307/caregate";
if (new URL(process.env.DATABASE_URL).pathname !== "/caregate")
  throw new Error("Local demo database required");
const db = new DatabaseService();
await db.onModuleInit();
const workflow = new WorkflowService(db),
  id = randomUUID();
const actor = {
  kind: "worker",
  id: "00000000-0000-4000-8000-000000000006",
  surgeryId: "clinic_001",
};
const fixture = new URL(`../tmp/recovery-${id}.json`, import.meta.url);
try {
  const proof = randomBytes(32).toString("base64url");
  await workflow.openVoice(
    {
      contract_version: "0.5.0",
      session_id: id,
      surgery_id: "clinic_001",
      resume_token: proof,
      synthetic_only: true,
      recovery_consent: true,
    },
    {
      session_seconds: 600,
      max_turns: 100,
      processing_timeout_seconds: 30,
      silence_timeout_seconds: 60,
      reconnect_grace_seconds: 15,
    },
  );
  const call = await db.db.call.findUniqueOrThrow({ where: { id } });
  await workflow.checkpoint(actor, id, randomUUID(), {
    contract_version: "0.2.0",
    expected_revision: call.revision,
    generation_id: call.generationId,
    status: "ACTIVE",
    escalation_locked: false,
    recovery_consent: true,
    requests: [
      {
        request_id: randomUUID(),
        intent: "BLOOD_TEST",
        fields: {
          patient_name: "Demo Disconnect",
          callback_id: "DEMO-WEBHOOK01",
          preferred_day: null,
        },
      },
    ],
  });
  await mkdir(new URL("../tmp/", import.meta.url), { recursive: true });
  await writeFile(fixture, JSON.stringify({ id, proof }));
  const python =
    process.platform === "win32"
      ? "services/ai-agent/.venv/Scripts/python.exe"
      : "services/ai-agent/.venv/bin/python";
  const client = spawnSync(
    python,
    [
      "-B",
      "scripts/recovery-rtc-client.py",
      "--synthetic-only",
      "--fixture",
      fileURLToPath(fixture),
    ],
    { cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8", timeout: 20000 },
  );
  if (client.status !== 0) throw new Error("Synthetic RTC connection failed");
  let dropped = false;
  for (let i = 0; i < 45; i++) {
    const saved = await db.db.call.findUniqueOrThrow({ where: { id } });
    if (saved.status === "DROPPED") {
      dropped = true;
      break;
    }
    await setTimeout(1000);
  }
  const count = await db.db.recoveryMessage.count({ where: { callId: id } });
  if (!dropped || count !== 1)
    throw new Error("Signed webhook recovery did not produce one durable simulated message");
  await workflow.finishVoice(actor, id, "DISCONNECTED", randomUUID());
  if ((await db.db.recoveryMessage.count({ where: { callId: id } })) !== 1)
    throw new Error("Duplicate recovery after replay");
  const result = {
    kind: "live-local-webhook-recovery",
    call_id: id,
    dropped: true,
    simulated_messages: count,
    replay_deduplicated: true,
    speech_requests: 0,
    real_delivery: false,
  };
  await writeFile(
    new URL("../evaluations/reports/recovery-webhook.json", import.meta.url),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
} finally {
  await unlink(fixture).catch(() => {});
  await workflow.finishVoice(actor, id, "CALLER_ENDED", randomUUID()).catch(() => {});
  await db.onModuleDestroy();
}
