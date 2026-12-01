import "reflect-metadata";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomUUID } from "node:crypto";
import { AppModule } from "../app.module.js";
import { configureApplication, configureBodyParsing } from "../configure.js";
import { createClient } from "../database/client.js";
import { seedDatabase } from "../database/seed.js";
import { tokenHash } from "../security/crypto.js";
import { canonical } from "../workflow/workflow.service.js";
import type { DialogueCommit, DraftIntake } from "../workflow/types.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patientSpecs, PATIENT_SEED } from "../database/demo-patients.js";
import { TokenVerifier, AccessToken } from "livekit-server-sdk";
import { createHash } from "node:crypto";
import { RecoveryService } from "../recovery/recovery.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import { VoiceService } from "../voice/voice.service.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
if (
  !adminUrl ||
  new URL(adminUrl).pathname !== "/caregate_test" ||
  !process.env.DATABASE_URL ||
  new URL(process.env.DATABASE_URL).pathname !== "/caregate_test"
) {
  throw new Error(
    "Integration tests require explicit URLs for the isolated caregate_test database",
  );
}
const admin = createClient(adminUrl);
const runtime = createClient(process.env.DATABASE_URL);
type Data = Record<string, unknown>;
type Credentials = { cookie: string; csrf: string };
type Options = {
  worker?: string;
  staff?: Credentials;
  key?: string;
  headers?: Record<string, string>;
};
let app: NestExpressApplication;
let base: string;
let maple: Credentials;
let willow: Credentials;

async function start() {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = module.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureBodyParsing(app);
  configureApplication(app);
  await app.listen(0, "127.0.0.1");
  base = await app.getUrl();
}
async function send(method: string, path: string, body?: unknown, opts: Options = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.worker) headers.Authorization = `Bearer caregate-worker-${opts.worker}-local-demo-only`;
  if (opts.staff) {
    headers.Cookie = opts.staff.cookie;
    headers["x-csrf-token"] = opts.staff.csrf;
  }
  if (method !== "GET") headers["idempotency-key"] = opts.key ?? randomUUID();
  Object.assign(headers, opts.headers);
  const response = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    headers: response.headers,
    data: (await response.json()) as Data,
  };
}
async function login(slug: string): Promise<Credentials> {
  const response = await send("POST", "/api/auth/login", {
    email: `${slug}-demo.reception@caregate.test`,
    password: "CareGate-local-demo-only!1",
  });
  expect(response.status).toBe(201);
  expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/);
  expect(response.headers.get("set-cookie")).toMatch(/SameSite=Strict/i);
  return {
    cookie: response.headers.get("set-cookie")!.split(";")[0]!,
    csrf: String(response.data.csrf_token),
  };
}
async function create(clinic = "clinic_001") {
  const id: string = randomUUID(),
    generation: string = randomUUID();
  const response = await send(
    "POST",
    "/api/calls",
    {
      contract_version: "0.2.0",
      surgery_id: clinic,
      call_id: id,
      generation_id: generation,
      synthetic_only: true,
    },
    { worker: clinic },
  );
  expect(response.status).toBe(201);
  return { id, generation, revision: Number(response.data.revision) };
}
function command(call: { generation: string; revision: number }) {
  return {
    contract_version: "0.2.0",
    generation_id: call.generation,
    expected_revision: call.revision,
  };
}
function draft(id = randomUUID(), complete = true) {
  return {
    request_id: id,
    intent: "APPOINTMENT" as const,
    fields: {
      patient_name: complete ? "Demo Patient" : null,
      callback_id: complete ? "DEMO-MAPLE001" : null,
      preferred_day: null,
    },
  };
}
async function checkpoint(
  call: { id: string; generation: string; revision: number },
  requests: unknown[],
  extra = {},
) {
  const result = await send(
    "PUT",
    `/api/calls/${call.id}/checkpoint`,
    {
      ...command(call),
      status: "ACTIVE",
      escalation_locked: false,
      recovery_consent: false,
      requests,
      ...extra,
    },
    { worker: "clinic_001" },
  );
  if (result.status === 200) call.revision = Number(result.data.revision);
  return result;
}
async function confirmed() {
  const call = await create();
  const request = draft();
  expect((await checkpoint(call, [request])).status).toBe(200);
  const result = await send(
    "POST",
    `/api/intake-requests/${request.request_id}/confirm`,
    { ...command(call), caller_confirmed: true },
    { worker: "clinic_001" },
  );
  expect(result.status).toBe(201);
  call.revision = Number(result.data.revision);
  return { call, request };
}

beforeAll(async () => {
  await seedDatabase(adminUrl);
  await start();
  maple = await login("maple");
  willow = await login("willow");
});
afterAll(async () => {
  await app?.close();
  await runtime.$disconnect();
  await admin.$disconnect();
});

test("voice proof, exact room grants, worker claim and tenant isolation survive reload", async () => {
  const voice = app.get(VoiceService),
    workflow = app.get(WorkflowService);
  const saved = {
    enabled: process.env.CAREGATE_VOICE_ENABLED,
    key: process.env.LIVEKIT_API_KEY,
    secret: process.env.LIVEKIT_API_SECRET,
  };
  process.env.CAREGATE_VOICE_ENABLED = "true";
  process.env.LIVEKIT_API_KEY = "devkey";
  process.env.LIVEKIT_API_SECRET = "secret";
  try {
    const id = randomUUID(),
      proof = "P".repeat(43);
    const body = {
      contract_version: "0.5.0" as const,
      session_id: id,
      surgery_id: "clinic_001",
      resume_token: proof,
      synthetic_only: true as const,
    };
    await workflow.openVoice(body, {
      session_seconds: 600,
      max_turns: 100,
      processing_timeout_seconds: 30,
      silence_timeout_seconds: 60,
      reconnect_grace_seconds: 15,
    });
    const row = await admin.voiceSession.findUniqueOrThrow({ where: { id } });
    expect(row.proofHash).toBe(tokenHash(proof));
    const joined = await send("POST", `/api/voice/sessions/${id}/token`, {
      contract_version: "0.5.0",
      resume_token: proof,
    });
    expect(joined.status).toBe(201);
    const grants = await new TokenVerifier("devkey", "secret").verify(
      String(joined.data.room_token),
    );
    expect(grants.sub).toBe(`caller-${id}`);
    expect(grants.video).toMatchObject({
      room: `caregate-${id}`,
      roomJoin: true,
      canPublishData: false,
      canPublishSources: ["microphone"],
      roomAdmin: false,
      roomCreate: false,
    });
    expect(Number(grants.exp) - Number(grants.nbf)).toBeLessThanOrEqual(120);
    expect(
      (
        await send("POST", `/api/voice/sessions/${id}/token`, {
          contract_version: "0.5.0",
          resume_token: "Q".repeat(43),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await send(
          "POST",
          `/api/voice/worker/${id}/claim`,
          { contract_version: "0.5.0", job_id: "AJ_test" },
          { worker: "clinic_002" },
        )
      ).status,
    ).toBe(404);
    const claimed = await send(
      "POST",
      `/api/voice/worker/${id}/claim`,
      { contract_version: "0.5.0", job_id: "AJ_test" },
      { worker: "clinic_001" },
    );
    expect(claimed.status).toBe(201);
    expect(
      (
        await send(
          "POST",
          `/api/voice/worker/${id}/claim`,
          { contract_version: "0.5.0", job_id: "AJ_other" },
          { worker: "clinic_001" },
        )
      ).status,
    ).toBe(409);
    const generation = (claimed.data.call as Data).generation_id;
    const observation = {
      contract_version: "0.5.0",
      event_id: randomUUID(),
      generation_id: generation,
      turn_id: randomUUID(),
      event_type: "FINAL_TRANSCRIPT",
      raw_transcript: "Yes.",
      normalized_transcript: "Yes",
      stt_model: "nova-3",
      tts_model: "aura-2-andromeda-en",
      worker_version: "0.5.0",
    };
    expect(
      (
        await send("POST", `/api/voice/worker/${id}/observations`, observation, {
          worker: "clinic_001",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await send("POST", `/api/voice/worker/${id}/observations`, observation, {
          worker: "clinic_001",
        })
      ).status,
    ).toBe(201);
    expect(
      await admin.auditEvent.count({ where: { callId: id, eventType: "VOICE_FINAL_TRANSCRIPT" } }),
    ).toBe(1);
    expect(
      (
        await send(
          "POST",
          `/api/voice/worker/${id}/observations`,
          { ...observation, event_id: randomUUID(), generation_id: randomUUID() },
          { worker: "clinic_001" },
        )
      ).status,
    ).toBe(409);
    process.env.CAREGATE_VOICE_ENABLED = "false";
    const cleanup = voice.removeRoom.bind(voice);
    let removedRoom: string | undefined;
    voice.removeRoom = (roomId: string) => {
      removedRoom = roomId;
      return Promise.resolve();
    };
    try {
      expect(
        (
          await send("POST", `/api/voice/sessions/${id}/end`, {
            contract_version: "0.5.0",
            resume_token: proof,
            event_id: randomUUID(),
          })
        ).status,
      ).toBe(201);
      expect(removedRoom).toBe(id);
    } finally {
      voice.removeRoom = cleanup;
    }
    process.env.CAREGATE_VOICE_ENABLED = "true";
    expect(
      (
        await send("POST", `/api/voice/sessions/${id}/token`, {
          contract_version: "0.5.0",
          resume_token: proof,
        })
      ).status,
    ).toBe(409);
    expect((await admin.call.findUniqueOrThrow({ where: { id } })).status).toBe("ENDED");
  } finally {
    for (const [key, value] of Object.entries({
      CAREGATE_VOICE_ENABLED: saved.enabled,
      LIVEKIT_API_KEY: saved.key,
      LIVEKIT_API_SECRET: saved.secret,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    expect(voice).toBeDefined();
  }
});

test("voice creation rejects missing consent and disabled configuration", async () => {
  const body = {
    contract_version: "0.5.0",
    session_id: randomUUID(),
    surgery_id: "clinic_001",
    resume_token: "P".repeat(43),
    synthetic_only: false,
  };
  expect((await send("POST", "/api/voice/sessions", body)).status).toBe(400);
  expect(
    (await send("POST", "/api/voice/sessions", { ...body, synthetic_only: true })).status,
  ).toBe(503);
});

async function recoveryFixture(consent = true, contact = true) {
  const id = randomUUID();
  await app.get(WorkflowService).openVoice(
    {
      contract_version: "0.5.0",
      session_id: id,
      surgery_id: "clinic_001",
      resume_token: "R".repeat(43),
      synthetic_only: true,
      recovery_consent: consent,
    },
    {
      session_seconds: 600,
      max_turns: 100,
      processing_timeout_seconds: 30,
      silence_timeout_seconds: 60,
      reconnect_grace_seconds: 15,
    },
  );
  const row = await admin.call.findUniqueOrThrow({ where: { id } });
  const call = { id, generation: row.generationId, revision: row.revision };
  const request = draft();
  if (!contact) request.fields.callback_id = null as unknown as string;
  expect((await checkpoint(call, [request], { recovery_consent: consent })).status).toBe(200);
  return { call, request };
}
const recoveryActor = {
  kind: "worker" as const,
  id: "00000000-0000-4000-8000-000000000005",
  surgeryId: "clinic_001",
};

test.each(["eligible", "no-consent", "no-contact", "emergency", "complete"])(
  "recovery eligibility is atomic and deduplicated: %s",
  async (kind) => {
    const { call, request } = await recoveryFixture(kind !== "no-consent", kind !== "no-contact");
    if (kind === "emergency")
      expect(
        (
          await checkpoint(call, [], {
            status: "ENDED",
            escalation_locked: true,
            recovery_consent: false,
          })
        ).status,
      ).toBe(200);
    if (kind === "complete") {
      const confirmed = await send(
        "POST",
        `/api/intake-requests/${request.request_id}/confirm`,
        { ...command(call), caller_confirmed: true },
        { worker: "clinic_001" },
      );
      expect(confirmed.status).toBe(201);
      call.revision = Number(confirmed.data.revision);
      const submitted = await send(
        "POST",
        "/api/intake-requests",
        { ...command(call), request_id: request.request_id },
        { worker: "clinic_001" },
      );
      expect(submitted.status).toBe(201);
    }
    const workflow = app.get(WorkflowService);
    await workflow.finishVoice(recoveryActor, call.id, "DISCONNECTED", randomUUID());
    await workflow.finishVoice(recoveryActor, call.id, "DISCONNECTED", randomUUID());
    const rows = await admin.recoveryMessage.findMany({ where: { callId: call.id } });
    expect(rows).toHaveLength(kind === "eligible" ? 1 : 0);
    if (rows[0]) {
      expect(rows[0].status).toBe("SIMULATED_SENT");
      expect(rows[0].message).not.toMatch(/blood|appointment|prescription|Demo Patient/);
    }
    expect(
      await admin.auditEvent.count({
        where: { callId: call.id, eventType: "VOICE_SESSION_ENDED" },
      }),
    ).toBe(1);
  },
);

test("simulated replies require staff/CSRF/tenant scope, deduplicate YES, and STOP is final", async () => {
  const { call } = await recoveryFixture();
  await app.get(WorkflowService).finishVoice(recoveryActor, call.id, "DISCONNECTED", randomUUID());
  const recovery = await admin.recoveryMessage.findUniqueOrThrow({ where: { callId: call.id } });
  const current = await admin.call.findUniqueOrThrow({ where: { id: call.id } });
  const body = {
    contract_version: "0.6.0",
    event_id: randomUUID(),
    expected_revision: current.revision,
    generation_id: current.generationId,
    reply: "YES",
  };
  const path = `/api/sms/${recovery.id}/reply`;
  expect((await send("POST", path, body, { worker: "clinic_001" })).status).toBe(403);
  expect((await send("POST", path, body, { staff: willow })).status).toBe(404);
  expect(
    (await send("POST", path, body, { staff: maple, headers: { "x-csrf-token": "invalid" } }))
      .status,
  ).toBe(403);
  const yes = await send("POST", path, body, { staff: maple });
  expect(yes.status).toBe(201);
  expect((await send("POST", path, body, { staff: maple })).data).toEqual(yes.data);
  const stop = {
    ...body,
    event_id: randomUUID(),
    expected_revision: yes.data.revision,
    reply: "STOP",
  };
  const stopped = await send("POST", path, stop, { staff: maple });
  expect(stopped.status).toBe(201);
  expect(
    (
      await send(
        "POST",
        path,
        { ...stop, event_id: randomUUID(), expected_revision: stopped.data.revision, reply: "YES" },
        { staff: maple },
      )
    ).status,
  ).toBe(409);
  const saved = await admin.call.findUniqueOrThrow({ where: { id: call.id } });
  expect(saved.status).toBe("DROPPED");
  expect(saved.recoveryConsent).toBe(false);
  expect(
    (await admin.recoveryMessage.findUniqueOrThrow({ where: { id: recovery.id } })).status,
  ).toBe("OPTED_OUT");
  expect(
    await admin.auditEvent.count({
      where: { callId: call.id, eventType: "RECOVERY_REVIEW_REQUESTED" },
    }),
  ).toBe(1);
});

test("console queries and evidence are scoped; evaluation totals cannot be fabricated by malformed counts", async () => {
  for (const path of ["overview", "policies", "recovery", "evaluations"]) {
    expect(
      (await send("GET", `/api/console/${path}?surgery_id=clinic_002`, undefined, { staff: maple }))
        .status,
    ).toBe(403);
    expect(
      (await send("GET", `/api/console/${path}`, undefined, { worker: "clinic_001" })).status,
    ).toBe(403);
  }
  const overview = await send("GET", "/api/console/overview?surgery_id=clinic_001", undefined, {
    staff: maple,
  });
  expect(overview.data.calls).toBe(await admin.call.count({ where: { surgeryId: "clinic_001" } }));
  const policies = await send("GET", "/api/console/policies?surgery_id=clinic_001", undefined, {
    staff: maple,
  });
  expect(policies.data.status).toBe("ENABLED");
  expect((policies.data.items as Data[]).map((p) => p.surgery_id)).toEqual(["clinic_001"]);
  const evaluation = {
    contract_version: "0.6.0",
    run_id: randomUUID(),
    surgery_id: "clinic_001",
    fixture_version: "test-0.6",
    runner_version: "test-0.6",
    model_id: "fixture-only",
    samples: 10,
    passed: 9,
    clinical_validation: false,
  };
  expect(
    (
      await send(
        "POST",
        "/api/console/evaluations",
        { ...evaluation, passed: 11 },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await send(
        "POST",
        "/api/console/evaluations",
        { ...evaluation, surgery_id: "clinic_002" },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(403);
  expect(
    (await send("POST", "/api/console/evaluations", evaluation, { worker: "clinic_001" })).status,
  ).toBe(201);
  expect(
    (await send("POST", "/api/console/evaluations", evaluation, { worker: "clinic_001" })).status,
  ).toBe(201);
  expect(await admin.evaluationRun.count({ where: { id: evaluation.run_id } })).toBe(1);
});

test("signed webhooks verify raw bytes, replay safely, and reconcile provider presence after grace", async () => {
  const { call } = await recoveryFixture();
  const env = { key: process.env.LIVEKIT_API_KEY, secret: process.env.LIVEKIT_API_SECRET };
  process.env.LIVEKIT_API_KEY = "devkey";
  process.env.LIVEKIT_API_SECRET = "secret";
  const voice = app.get(VoiceService),
    recovery = app.get(RecoveryService);
  const present = voice.callerPresent.bind(voice),
    remove = voice.removeRoom.bind(voice);
  let connected = true;
  voice.callerPresent = async () => connected;
  voice.removeRoom = async () => {};
  try {
    const event = {
      id: randomUUID(),
      event: "participant_left",
      createdAt: String(Math.floor(Date.now() / 1000)),
      room: { name: `caregate-${call.id}` },
      participant: { identity: `caller-${call.id}` },
    };
    const token = new AccessToken("devkey", "secret", { ttl: 60 });
    token.sha256 = createHash("sha256").update(JSON.stringify(event)).digest("base64");
    const authorization = await token.toJwt();
    expect(
      (await send("POST", "/api/webhooks/livekit", event, { headers: { authorization: "forged" } }))
        .status,
    ).toBe(401);
    expect(
      (
        await send(
          "POST",
          "/api/webhooks/livekit",
          { ...event, event: "room_finished" },
          { headers: { authorization } },
        )
      ).status,
    ).toBe(401);
    for (let i = 0; i < 2; i++)
      expect(
        (
          await send("POST", "/api/webhooks/livekit", event, {
            headers: { authorization, "Content-Type": "application/webhook+json" },
          })
        ).status,
      ).toBe(201);
    expect(await admin.webhookReceipt.count({ where: { id: event.id } })).toBe(1);
    await admin.voiceSession.update({
      where: { id: call.id },
      data: { disconnectedAt: new Date(Date.now() - 16000) },
    });
    await recovery.reconcile();
    expect((await admin.call.findUniqueOrThrow({ where: { id: call.id } })).status).toBe("ACTIVE");
    expect(await admin.recoveryMessage.count({ where: { callId: call.id } })).toBe(0);
    connected = false;
    await admin.voiceSession.update({
      where: { id: call.id },
      data: { disconnectedAt: new Date(Date.now() - 16000) },
    });
    await recovery.reconcile();
    await recovery.reconcile();
    expect((await admin.call.findUniqueOrThrow({ where: { id: call.id } })).status).toBe("DROPPED");
    expect(await admin.recoveryMessage.count({ where: { callId: call.id } })).toBe(1);
  } finally {
    voice.callerPresent = present;
    voice.removeRoom = remove;
    for (const [name, val] of Object.entries({
      LIVEKIT_API_KEY: env.key,
      LIVEKIT_API_SECRET: env.secret,
    })) {
      if (val === undefined) delete process.env[name];
      else process.env[name] = val;
    }
  }
});

test("synthetic seeding is repeatable and stores hashes, not passwords or tokens", async () => {
  await seedDatabase(adminUrl);
  expect(await admin.staffUser.count()).toBe(6);
  expect(await admin.membership.count()).toBe(6);
  const user = await admin.staffUser.findFirstOrThrow();
  expect(user.passwordHash).toMatch(/^scrypt:/);
  const worker = await admin.workerCredential.findFirstOrThrow();
  expect(worker.tokenHash).toMatch(/^[a-f0-9]{64}$/);
});
test("rejects unknown credentials, forged role fields, and foreign login origins", async () => {
  expect(
    (await send("POST", "/api/auth/login", { email: "nobody@caregate.test", password: "bad" }))
      .status,
  ).toBe(401);
  expect(
    (
      await send("POST", "/api/auth/login", {
        email: "maple-demo.reception@caregate.test",
        password: "CareGate-local-demo-only!1",
        role: "PRACTICE_ADMIN",
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await send(
        "POST",
        "/api/auth/login",
        { email: "maple-demo.reception@caregate.test", password: "CareGate-local-demo-only!1" },
        { headers: { Origin: "https://foreign.example" } },
      )
    ).status,
  ).toBe(403);
});
test("staff sessions are scoped and worker credentials cannot impersonate staff", async () => {
  const response = await send("GET", "/api/auth/me", undefined, { staff: maple });
  expect(response.status).toBe(200);
  expect(response.data.memberships).toEqual([{ surgery_id: "clinic_001", role: "RECEPTIONIST" }]);
  expect(JSON.stringify(response.data)).not.toMatch(/password|tokenHash|csrfHash/);
  expect((await send("GET", "/api/auth/me", undefined, { worker: "clinic_001" })).status).toBe(403);
  expect((await send("GET", "/api/calls")).status).toBe(401);
});
test("create is idempotent across duplicate HTTP attempts; conflicting reuse is rejected", async () => {
  const key = randomUUID();
  const body = {
    contract_version: "0.2.0",
    surgery_id: "clinic_001",
    call_id: randomUUID(),
    generation_id: randomUUID(),
    synthetic_only: true,
  };
  const responses = await Promise.all([
    send("POST", "/api/calls", body, { worker: "clinic_001", key }),
    send("POST", "/api/calls", body, { worker: "clinic_001", key }),
  ]);
  expect(responses.map((r) => r.status)).toEqual([201, 201]);
  expect(responses[0]!.data).toEqual(responses[1]!.data);
  expect(await admin.auditEvent.count({ where: { callId: body.call_id } })).toBe(1);
  expect(
    (
      await send(
        "POST",
        "/api/calls",
        { ...body, generation_id: randomUUID() },
        { worker: "clinic_001", key },
      )
    ).status,
  ).toBe(409);
});
test("tenant isolation holds for reads, writes, listing, and database foreign keys", async () => {
  const call = await create("clinic_002");
  expect((await send("GET", `/api/calls/${call.id}`, undefined, { staff: maple })).status).toBe(
    404,
  );
  expect(
    (await send("GET", `/api/calls/${call.id}`, undefined, { worker: "clinic_001" })).status,
  ).toBe(404);
  expect(
    (await send("GET", "/api/calls?surgery_id=clinic_002", undefined, { staff: maple })).status,
  ).toBe(403);
  const response = await send(
    "POST",
    "/api/calls",
    {
      contract_version: "0.2.0",
      surgery_id: "clinic_002",
      call_id: randomUUID(),
      generation_id: randomUUID(),
      synthetic_only: true,
    },
    { worker: "clinic_001" },
  );
  expect(response.status).toBe(403);
  await expect(
    admin.intakeRequest.create({
      data: {
        id: randomUUID(),
        surgeryId: "clinic_001",
        callId: call.id,
        intent: "APPOINTMENT",
        fields: {},
      },
    }),
  ).rejects.toThrow();
});
test("incomplete intake cannot be confirmed; draft cannot be submitted", async () => {
  const call = await create();
  const request = draft(randomUUID(), false);
  expect((await checkpoint(call, [request])).status).toBe(200);
  expect(
    (
      await send(
        "POST",
        `/api/intake-requests/${request.request_id}/confirm`,
        { ...command(call), caller_confirmed: true },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await send(
        "POST",
        "/api/intake-requests",
        { ...command(call), request_id: request.request_id },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(409);
});
test("multiple drafts persist; corrections invalidate confirmation", async () => {
  const { call, request } = await confirmed();
  const second = { ...draft(), intent: "BLOOD_TEST" };
  expect(
    (
      await checkpoint(call, [
        { ...request, fields: { ...request.fields, patient_name: "Demo Corrected" } },
        second,
      ])
    ).status,
  ).toBe(200);
  const response = await send("GET", `/api/calls/${call.id}`, undefined, { worker: "clinic_001" });
  const requests = response.data.requests as { status: string }[];
  expect(requests).toHaveLength(2);
  expect(requests.every((r) => r.status === "DRAFT")).toBe(true);
  expect(
    (
      await send(
        "POST",
        "/api/intake-requests",
        { ...command(call), request_id: request.request_id },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(409);
});
test("confirmed intake commits once, cannot be edited, and can be acknowledged by assigned staff", async () => {
  const { call, request } = await confirmed();
  const body = { ...command(call), request_id: request.request_id },
    key = randomUUID();
  const first = await send("POST", "/api/intake-requests", body, { worker: "clinic_001", key });
  expect(first.status).toBe(201);
  expect(first.data.booked).toBe(false);
  expect(
    (await send("POST", "/api/intake-requests", body, { worker: "clinic_001", key })).data,
  ).toEqual(first.data);
  expect(
    await admin.auditEvent.count({ where: { callId: call.id, eventType: "REQUEST_SUBMITTED" } }),
  ).toBe(1);
  call.revision = Number(first.data.revision);
  expect(
    (
      await checkpoint(call, [
        { ...request, fields: { ...request.fields, patient_name: "Demo Changed" } },
      ])
    ).status,
  ).toBe(409);
  expect(
    (
      await send(
        "PATCH",
        `/api/intake-requests/${request.request_id}`,
        { ...command(call), reviewed: true },
        { staff: willow },
      )
    ).status,
  ).toBe(404);
  const review = await send(
    "PATCH",
    `/api/intake-requests/${request.request_id}`,
    { ...command(call), reviewed: true },
    { staff: maple },
  );
  expect(review.status).toBe(200);
  expect(review.data.request_status).toBe("REVIEWED");
});
test("worker generations reject stale writes and checkpoints use optimistic revisions", async () => {
  const call = await create();
  const oldGeneration = call.generation;
  const claim = await send(
    "POST",
    `/api/calls/${call.id}/claim`,
    { contract_version: "0.2.0", expected_revision: 0, new_generation_id: randomUUID() },
    { worker: "clinic_001" },
  );
  expect(claim.status).toBe(201);
  call.revision = Number(claim.data.revision);
  expect((await checkpoint(call, [])).data.error).toBe("STALE_GENERATION");
  call.generation = String(claim.data.generation_id);
  expect((await checkpoint(call, [])).status).toBe(200);
  expect(
    (
      await send(
        "PUT",
        `/api/calls/${call.id}/checkpoint`,
        {
          ...command(call),
          expected_revision: 0,
          status: "ACTIVE",
          escalation_locked: false,
          recovery_consent: false,
          requests: [],
        },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(409);
  expect(oldGeneration).not.toBe(call.generation);
});
test("simultaneous checkpoints cannot overwrite one another", async () => {
  const call = await create();
  const body = {
    ...command(call),
    status: "ACTIVE",
    escalation_locked: false,
    recovery_consent: false,
    requests: [],
  };
  const responses = await Promise.all([
    send("PUT", `/api/calls/${call.id}/checkpoint`, body, { worker: "clinic_001" }),
    send("PUT", `/api/calls/${call.id}/checkpoint`, body, { worker: "clinic_001" }),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await admin.call.findUniqueOrThrow({ where: { id: call.id } })).revision).toBe(1);
});
test("escalation lock prevents further intake, recovery consent, and worker claims", async () => {
  const { call, request } = await confirmed();
  expect((await checkpoint(call, [], { escalation_locked: true, status: "ENDED" })).status).toBe(
    200,
  );
  expect(
    (
      await send(
        "POST",
        "/api/intake-requests",
        { ...command(call), request_id: request.request_id },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(409);
  expect((await checkpoint(call, [], { recovery_consent: true })).status).toBe(409);
  expect(
    (
      await send(
        "POST",
        `/api/calls/${call.id}/claim`,
        {
          contract_version: "0.2.0",
          expected_revision: call.revision,
          new_generation_id: randomUUID(),
        },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(409);
  const safety = await send("GET", "/api/safety-events", undefined, { staff: maple });
  expect(safety.status).toBe(200);
});
test("events are deduplicated and cannot invent authoritative submission events", async () => {
  const call = await create(),
    key = randomUUID();
  const body = {
    contract_version: "0.2.0",
    generation_id: call.generation,
    event_id: randomUUID(),
    event_type: "TURN_RECEIVED",
    sequence: 1,
    transcript: "A synthetic administrative question",
  };
  expect(
    (await send("POST", `/api/calls/${call.id}/events`, body, { worker: "clinic_001", key }))
      .status,
  ).toBe(201);
  expect(
    (await send("POST", `/api/calls/${call.id}/events`, body, { worker: "clinic_001", key }))
      .status,
  ).toBe(201);
  expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(1);
  expect(
    (
      await send(
        "POST",
        `/api/calls/${call.id}/events`,
        { ...body, event_type: "REQUEST_SUBMITTED" },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(400);
});
test("CSRF checks and logout revoke the actual session", async () => {
  const cedar = await login("cedar");
  expect(
    (
      await send("POST", "/api/auth/logout", undefined, {
        staff: cedar,
        headers: { "x-csrf-token": "forged" },
      })
    ).status,
  ).toBe(403);
  expect((await send("POST", "/api/auth/logout", undefined, { staff: cedar })).status).toBe(201);
  expect((await send("GET", "/api/auth/me", undefined, { staff: cedar })).status).toBe(401);
});
test("expired and revoked credentials fail on subsequent requests", async () => {
  const token = tokenHash("caregate-worker-clinic_003-local-demo-only");
  const original = await admin.workerCredential.findUniqueOrThrow({ where: { tokenHash: token } });
  try {
    await admin.workerCredential.update({ where: { tokenHash: token }, data: { active: false } });
    expect(
      (
        await send("GET", "/api/calls/00000000-0000-0000-0000-000000000001", undefined, {
          worker: "clinic_003",
        })
      ).status,
    ).toBe(401);
    await admin.workerCredential.update({
      where: { tokenHash: token },
      data: { active: true, expiresAt: new Date(0) },
    });
    expect(
      (
        await send("GET", "/api/calls/00000000-0000-0000-0000-000000000001", undefined, {
          worker: "clinic_003",
        })
      ).status,
    ).toBe(401);
  } finally {
    await admin.workerCredential.update({
      where: { tokenHash: token },
      data: { active: original.active, expiresAt: original.expiresAt },
    });
  }
  const session = await login("cedar");
  await admin.staffSession.update({
    where: { tokenHash: tokenHash(session.cookie.split("=")[1]!) },
    data: { expiresAt: new Date(0) },
  });
  expect((await send("GET", "/api/auth/me", undefined, { staff: session })).status).toBe(401);
});
test("runtime database grants prevent audit edits and deletes", async () => {
  const call = await create();
  await expect(
    runtime.$executeRaw`UPDATE audit_events SET event_type = 'FORGED' WHERE call_id = ${call.id}`,
  ).rejects.toThrow(/denied/i);
  await expect(
    runtime.$executeRaw`DELETE FROM audit_events WHERE call_id = ${call.id}`,
  ).rejects.toThrow(/denied/i);
  expect(await admin.auditEvent.count({ where: { callId: call.id } })).toBe(1);
});
test("an audit write failure rolls back submission and its receipt; the same retry can then succeed", async () => {
  const { call, request } = await confirmed();
  const body = { ...command(call), request_id: request.request_id },
    key = randomUUID();
  try {
    await admin.$executeRawUnsafe(
      "REVOKE INSERT ON caregate_test.audit_events FROM 'caregate_app'@'%'",
    );
    const response = await send("POST", "/api/intake-requests", body, {
      worker: "clinic_001",
      key,
    });
    expect(response.status).toBe(503);
    expect(response.data).toEqual({ error: "DEPENDENCY_UNAVAILABLE" });
    expect(
      (await admin.intakeRequest.findUniqueOrThrow({ where: { id: request.request_id } })).status,
    ).toBe("CONFIRMED");
    expect((await admin.call.findUniqueOrThrow({ where: { id: call.id } })).revision).toBe(
      call.revision,
    );
    expect(await admin.operationReceipt.count({ where: { key } })).toBe(0);
  } finally {
    await admin.$executeRawUnsafe(
      "GRANT INSERT ON caregate_test.audit_events TO 'caregate_app'@'%'",
    );
  }
  expect(
    (await send("POST", "/api/intake-requests", body, { worker: "clinic_001", key })).status,
  ).toBe(201);
});
test("pagination is bounded and malformed payloads do not leak their contents", async () => {
  expect((await send("GET", "/api/calls?limit=100", undefined, { staff: maple })).status).toBe(400);
  const calls = await send("GET", "/api/calls?limit=2", undefined, { staff: maple });
  expect(
    (calls.data.items as { surgery_id: string }[]).every((c) => c.surgery_id === "clinic_001"),
  ).toBe(true);
  const response = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"password":"do-not-echo-this"',
  });
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain("do-not-echo-this");
  const big = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "x".repeat(20000) }),
  });
  expect(big.status).toBe(413);
});
test("call checkpoints and sessions survive an API process replacement", async () => {
  const call = await create();
  const request = draft();
  expect((await checkpoint(call, [request])).status).toBe(200);
  await app.close();
  await start();
  const saved = await send("GET", `/api/calls/${call.id}`, undefined, { staff: maple });
  expect(saved.status).toBe(200);
  expect(saved.data.revision).toBe(call.revision);
  expect((saved.data.requests as { request_id: string }[])[0]!.request_id).toBe(request.request_id);
});

function dialogueBody(
  call: { id: string; generation: string; revision: number },
  requests: DraftIntake[] = [draft()],
  sequence = 1,
  text = "appointment for Demo Patient, DEMO-MAPLE001",
): DialogueCommit {
  const turn = { turn_id: randomUUID(), sequence, transcript: text, language: "en", stt_ok: true };
  return {
    contract_version: "0.3.0",
    generation_id: call.generation,
    expected_revision: call.revision,
    turn,
    requests,
    submit_request_id: null,
    caller_confirmed: false,
    status: "ACTIVE",
    escalation_locked: false,
    dialogue_state: {
      schema_version: "0.3.0",
      state: "AWAITING_CONFIRMATION",
      queue: requests.map((r) => r.request_id),
      active_request_id: requests[0]!.request_id,
      completed_ids: [],
      shared_fields: requests[0]!.fields,
      handoff_requested: false,
      last_turn_id: turn.turn_id,
      last_sequence: sequence,
      input_hash: tokenHash(canonical({ language: "en", stt_ok: true, transcript: text })),
      last_reply: {
        contract_version: "0.3.0",
        call_id: call.id,
        turn_id: turn.turn_id,
        sequence,
        state: "AWAITING_CONFIRMATION",
        action: "CONFIRM",
        template_id: "confirm",
        response_text: "Synthetic confirmation question. No appointment is booked.",
        durable: true,
        trace: {
          safety_version: "synthetic-rules-0.3.0",
          prompt_version: "admin-proposal-0.3.0",
          validator_version: "template-guard-0.3.0",
          provider_id: "integration-proposal",
          provider_called: true,
          safety_route: "ROUTINE",
          rule_ids: [],
        },
      },
    },
  };
}
async function saveDialogue(
  call: { id: string; revision: number },
  body: DialogueCommit,
  key = randomUUID(),
) {
  const result = await send("POST", `/api/calls/${call.id}/dialogue`, body, {
    worker: "clinic_001",
    key,
  });
  if (result.status === 201) call.revision = Number(result.data.revision);
  return result;
}
function submission(
  call: { id: string; generation: string; revision: number },
  request: DraftIntake,
) {
  const body = dialogueBody(call, [request], 2, "yes");
  body.submit_request_id = request.request_id;
  body.caller_confirmed = true;
  Object.assign(body.dialogue_state, {
    state: "READY",
    queue: [],
    active_request_id: null,
    completed_ids: [request.request_id],
  });
  Object.assign(body.dialogue_state.last_reply, {
    state: "READY",
    action: "RECORDED",
    template_id: "recorded",
    response_text: "Synthetic intake saved for staff review. No appointment was booked.",
  });
  body.dialogue_state.last_reply.trace.provider_called = false;
  return body;
}

test("dialogue commits confirmation, turn, snapshot and audit once; survives restart", async () => {
  const call = await create();
  const request = draft();
  expect((await saveDialogue(call, dialogueBody(call, [request]))).status).toBe(201);
  const body = submission(call, request);
  const key = randomUUID();
  const first = await saveDialogue(call, body, key);
  expect(first.status).toBe(201);
  await app.close();
  await start();
  const duplicate = await saveDialogue(call, body, key);
  expect(duplicate).toMatchObject({ status: 201, data: first.data });
  const saved = await send("GET", `/api/calls/${call.id}`, undefined, { worker: "clinic_001" });
  expect(saved.data.dialogue_state).toEqual(body.dialogue_state);
  expect(saved.data.turns as unknown[]).toHaveLength(2);
  expect((saved.data.requests as { status: string }[])[0]!.status).toBe("SUBMITTED");
  expect(
    await admin.auditEvent.count({ where: { callId: call.id, eventType: "REQUEST_SUBMITTED" } }),
  ).toBe(1);
  expect(
    await admin.auditEvent.count({ where: { callId: call.id, eventType: "REQUEST_CONFIRMED" } }),
  ).toBe(1);
});

test("dialogue rejects premature or changed-details submission and legacy writes", async () => {
  const call = await create();
  const request = draft();
  const premature = submission(call, request);
  premature.turn.sequence = 1;
  premature.dialogue_state.last_sequence = 1;
  premature.dialogue_state.last_reply.sequence = 1;
  expect((await saveDialogue(call, premature)).status).toBe(409);
  expect((await saveDialogue(call, dialogueBody(call, [request]))).status).toBe(201);
  const changed = submission(call, {
    ...request,
    fields: { ...request.fields, patient_name: "Demo Changed" },
  });
  expect((await saveDialogue(call, changed)).status).toBe(409);
  expect((await checkpoint(call, [request])).status).toBe(409);
  expect(
    (
      await send(
        "POST",
        `/api/intake-requests/${request.request_id}/confirm`,
        { ...command(call), caller_confirmed: true },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(409);
  expect(
    (await admin.intakeRequest.findUniqueOrThrow({ where: { id: request.request_id } })).status,
  ).toBe("DRAFT");
  expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(1);
});

test("dialogue rejects false yes, false recorded output and wrong correlation atomically", async () => {
  const call = await create();
  const request = draft();
  expect((await saveDialogue(call, dialogueBody(call, [request]))).status).toBe(201);
  const no = submission(call, request);
  no.turn.transcript = "no";
  no.dialogue_state.input_hash = tokenHash(
    canonical({ language: "en", stt_ok: true, transcript: "no" }),
  );
  expect((await saveDialogue(call, no)).status).toBe(409);
  const fake = dialogueBody(call, [request], 2);
  fake.dialogue_state.last_reply.action = "RECORDED";
  expect((await saveDialogue(call, fake)).status).toBe(400);
  const mismatch = dialogueBody(call, [request], 2);
  mismatch.dialogue_state.last_reply.call_id = randomUUID();
  expect((await saveDialogue(call, mismatch)).status).toBe(400);
  const badQueue = dialogueBody(call, [request], 2);
  badQueue.dialogue_state.queue.push(randomUUID());
  expect((await saveDialogue(call, badQueue)).status).toBe(400);
  expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(1);
});

test("dialogue stops routine work after escalation, records trace and respects tenants", async () => {
  const call = await create();
  const body = dialogueBody(call);
  body.requests = [];
  body.status = "ENDED";
  body.escalation_locked = true;
  Object.assign(body.dialogue_state, { state: "ESCALATED", queue: [], active_request_id: null });
  Object.assign(body.dialogue_state.last_reply, {
    state: "ESCALATED",
    action: "STOP",
    template_id: "emergency_stop",
    response_text: "Synthetic safety stop. Clinical instructions disabled.",
  });
  Object.assign(body.dialogue_state.last_reply.trace, {
    safety_route: "EMERGENCY",
    provider_called: false,
  });
  expect(
    (await send("POST", `/api/calls/${call.id}/dialogue`, body, { worker: "clinic_002" })).status,
  ).toBe(404);
  expect((await saveDialogue(call, body)).status).toBe(201);
  expect((await saveDialogue(call, dialogueBody(call, [draft()], 2))).status).toBe(409);
  const events = await send("GET", `/api/calls/${call.id}/events`, undefined, { staff: maple });
  expect(JSON.stringify(events.data)).toContain("synthetic-rules-0.3.0");
  expect(
    await admin.auditEvent.count({ where: { callId: call.id, eventType: "SAFETY_ESCALATED" } }),
  ).toBe(1);
  expect(await admin.intakeRequest.count({ where: { callId: call.id } })).toBe(0);
});

test("dialogue forced audit failure rolls back turn, intake and snapshot then permits retry", async () => {
  const call = await create();
  const body = dialogueBody(call);
  const key = randomUUID();
  await admin.$executeRawUnsafe(
    "REVOKE INSERT ON caregate_test.audit_events FROM 'caregate_app'@'%'",
  );
  try {
    expect((await saveDialogue(call, body, key)).status).toBe(503);
    expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(0);
    expect(await admin.intakeRequest.count({ where: { callId: call.id } })).toBe(0);
    expect(
      (await admin.call.findUniqueOrThrow({ where: { id: call.id } })).dialogueState,
    ).toBeNull();
    expect(await admin.operationReceipt.count({ where: { key } })).toBe(0);
  } finally {
    await admin.$executeRawUnsafe(
      "GRANT INSERT ON caregate_test.audit_events TO 'caregate_app'@'%'",
    );
  }
  expect((await saveDialogue(call, body, key)).status).toBe(201);
});

test("dialogue rejects replaced worker and replayed sequence", async () => {
  const call = await create();
  const body = dialogueBody(call);
  expect((await saveDialogue(call, body)).status).toBe(201);
  const stale = dialogueBody(call, body.requests, 2);
  const claimed = await send(
    "POST",
    `/api/calls/${call.id}/claim`,
    {
      contract_version: "0.2.0",
      expected_revision: call.revision,
      new_generation_id: randomUUID(),
    },
    { worker: "clinic_001" },
  );
  expect(claimed.status).toBe(201);
  stale.expected_revision = Number(claimed.data.revision);
  expect((await saveDialogue(call, stale)).status).toBe(409);
  body.expected_revision = Number(claimed.data.revision);
  body.generation_id = String(claimed.data.generation_id);
  expect((await saveDialogue(call, body)).status).toBe(400);
});

test("real Python dialogue worker completes intake, resumes, deduplicates and stops through HTTP", async () => {
  const repo = fileURLToPath(new URL("../../../../", import.meta.url));
  const { stdout } = await promisify(execFile)(
    "uv",
    [
      "run",
      "--frozen",
      "--project",
      "services/ai-agent",
      "python",
      "scripts/dialogue-demo.py",
      "--api-origin",
      base,
    ],
    {
      cwd: repo,
      env: { ...process.env, CAREGATE_WORKER_TOKEN: "caregate-worker-clinic_001-local-demo-only" },
      timeout: 45000,
    },
  );
  expect(JSON.parse(stdout)).toMatchObject({
    passed: true,
    submitted_requests: 2,
    restart_and_duplicate_checked: true,
    clinical_validation: false,
  });
}, 50000);

function policyBody(call: { id: string; generation: string; revision: number }, sequence = 1) {
  const manifest = JSON.parse(
    readFileSync(
      new URL("../../../../knowledge-base/index/manifest.json", import.meta.url),
      "utf8",
    ),
  ) as { active: Record<string, string> };
  const snapshotId = manifest.active.clinic_001!;
  const snapshot = JSON.parse(
    readFileSync(
      new URL(`../../../../knowledge-base/index/snapshots/${snapshotId}.json`, import.meta.url),
      "utf8",
    ),
  ) as {
    chunks: {
      document_id: string;
      version: string;
      section_id: string;
      chunk_id: string;
      content_hash: string;
      text: string;
    }[];
  };
  const chunk = snapshot.chunks.find((c) => c.section_id === "hours")!;
  const body = dialogueBody(call, [draft()], sequence, "opening hours");
  body.contract_version = "0.4.0";
  body.requests = [];
  Object.assign(body.dialogue_state, {
    schema_version: "0.4.0",
    state: "READY",
    queue: [],
    active_request_id: null,
    shared_fields: { patient_name: null, callback_id: null, preferred_day: null },
    policy_pin: { surgery_id: "clinic_001", snapshot_id: snapshotId, index_version: "bm25-0.4.0" },
  });
  Object.assign(body.dialogue_state.last_reply, {
    contract_version: "0.4.0",
    state: "READY",
    action: "ANSWER",
    template_id: "policy_answer",
    response_text: `Synthetic demo policy: ${chunk.text}`,
    evidence: [
      {
        surgery_id: "clinic_001",
        document_id: chunk.document_id,
        version: chunk.version,
        section_id: chunk.section_id,
        snapshot_id: snapshotId,
        chunk_id: chunk.chunk_id,
        content_hash: chunk.content_hash,
        passage: chunk.text,
      },
    ],
    retrieval: {
      version: "0.4.0",
      index_version: "bm25-0.4.0",
      snapshot_id: snapshotId,
      outcome: "ANSWER",
      candidate_count: 1,
      top_score: 2.0,
      query_coverage: 1.0,
      elapsed_ms: 1.0,
    },
  });
  return body;
}

test("policy evidence, snapshot pin and retrieval trace persist with no intake", async () => {
  const call = await create();
  const body = policyBody(call);
  expect((await saveDialogue(call, body)).status).toBe(201);
  const saved = await send("GET", `/api/calls/${call.id}`, undefined, { staff: maple });
  expect(saved.data.dialogue_state).toEqual(body.dialogue_state);
  expect(saved.data.requests).toEqual([]);
  const audit = await admin.auditEvent.findFirstOrThrow({
    where: { callId: call.id, eventType: "DIALOGUE_SAVED" },
  });
  expect(audit.payload).toMatchObject({
    policy_pin: body.dialogue_state.policy_pin,
    evidence: body.dialogue_state.last_reply.evidence,
    retrieval: body.dialogue_state.last_reply.retrieval,
  });
  await app.close();
  await start();
  expect(
    (await send("GET", `/api/calls/${call.id}`, undefined, { worker: "clinic_001" })).data
      .dialogue_state,
  ).toEqual(body.dialogue_state);
});

test("policy answers reject foreign, fabricated or mismatched evidence and remain atomic", async () => {
  const call = await create();
  for (const kind of ["tenant", "quote", "digest", "snapshot", "version", "safety"] as const) {
    const body = policyBody(call);
    const reply = body.dialogue_state.last_reply;
    if (kind === "tenant") reply.evidence![0]!.surgery_id = "clinic_002";
    if (kind === "quote") reply.response_text = "The practice opens at midnight.";
    if (kind === "digest") reply.evidence![0]!.content_hash = "0".repeat(64);
    if (kind === "snapshot") reply.retrieval!.snapshot_id = "0".repeat(64);
    if (kind === "version") body.contract_version = "0.3.0";
    if (kind === "safety") reply.trace.safety_route = "EMERGENCY";
    expect((await saveDialogue(call, body)).status).toBe(400);
  }
  expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(0);
  expect((await admin.call.findUniqueOrThrow({ where: { id: call.id } })).dialogueState).toBeNull();
});

test("call policy pin cannot be replaced or cleared after its first committed turn", async () => {
  const call = await create();
  expect((await saveDialogue(call, policyBody(call))).status).toBe(201);
  const changed = policyBody(call, 2);
  changed.dialogue_state.policy_pin!.snapshot_id = "0".repeat(64);
  expect((await saveDialogue(call, changed)).status).toBe(409);
  const cleared = policyBody(call, 2);
  cleared.dialogue_state.policy_pin = null;
  expect((await saveDialogue(call, cleared)).status).toBe(409);
});

test("conversation 0.8 context persists and rejects foreign scope, overflow and downgrade", async () => {
  const call = await create();
  function conversational() {
    const body = dialogueBody(call);
    body.contract_version = "0.8.0";
    body.dialogue_state.schema_version = "0.8.0";
    body.dialogue_state.last_reply.contract_version = "0.8.0";
    body.dialogue_state.last_reply.trace.prompt_version = "conversation-plan-0.8.0";
    body.dialogue_state.last_reply.trace.validator_version = "template-guard-0.8.0";
    body.dialogue_state.conversation = {
      surgery_id: "clinic_001",
      call_id: call.id,
      messages: [{ role: "user", content: body.turn.transcript }],
      policy_topic: null,
      demo_kind: "patients",
    };
    return body;
  }
  for (const kind of ["tenant", "call", "overflow", "downgrade", "missing"] as const) {
    const body = conversational();
    if (kind === "tenant") body.dialogue_state.conversation!.surgery_id = "clinic_002";
    if (kind === "call") body.dialogue_state.conversation!.call_id = randomUUID();
    if (kind === "overflow")
      body.dialogue_state.conversation!.messages = Array.from({ length: 9 }, () => ({
        role: "user" as const,
        content: "Hi",
      }));
    if (kind === "downgrade") {
      body.contract_version = "0.4.0";
      body.dialogue_state.schema_version = "0.4.0";
      body.dialogue_state.last_reply.contract_version = "0.4.0";
    }
    if (kind === "missing") body.dialogue_state.conversation = null;
    expect((await saveDialogue(call, body)).status).toBe(400);
  }
  expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(0);
  const body = conversational();
  expect((await saveDialogue(call, body)).status).toBe(201);
  const saved = await send("GET", `/api/calls/${call.id}`, undefined, { worker: "clinic_001" });
  expect(saved.data.dialogue_state).toEqual(body.dialogue_state);
  expect(
    (await send("GET", `/api/calls/${call.id}`, undefined, { worker: "clinic_002" })).status,
  ).toBe(404);
});

test("a model's semantic agreement cannot replace explicit caller confirmation", async () => {
  const call = await create();
  const request = draft();
  expect((await saveDialogue(call, dialogueBody(call, [request]))).status).toBe(201);
  const body = dialogueBody(call, [request], 2, "Sounds good to me");
  body.contract_version = "0.8.0";
  body.dialogue_state.schema_version = "0.8.0";
  body.dialogue_state.last_reply.contract_version = "0.8.0";
  body.dialogue_state.conversation = {
    surgery_id: "clinic_001",
    call_id: call.id,
    messages: [],
    policy_topic: null,
    demo_kind: null,
  };
  body.submit_request_id = request.request_id;
  body.caller_confirmed = true;
  body.dialogue_state.last_reply.action = "RECORDED";
  expect((await saveDialogue(call, body)).status).toBe(409);
  expect(
    (await admin.intakeRequest.findUniqueOrThrow({ where: { id: request.request_id } })).status,
  ).toBe("DRAFT");
});

test("actual Python conversational engine persists scoped history, demo choice, confirmation and citations", async () => {
  const repo = fileURLToPath(new URL("../../../../", import.meta.url));
  const { stdout } = await promisify(execFile)(
    "uv",
    [
      "run",
      "--frozen",
      "--project",
      "services/ai-agent",
      "python",
      "scripts/conversation-boundary-check.py",
      "--synthetic-only",
      "--api-origin",
      base,
    ],
    { cwd: repo, env: process.env, timeout: 45000 },
  );
  expect(JSON.parse(stdout)).toMatchObject({
    passed: true,
    actual_backend: true,
    hosted_llm_requests: 0,
    turns: 7,
    submitted_synthetic_requests: 1,
    contract_version: "0.8.0",
  });
}, 50000);

test("patient seed is repeatable, synthetic, varied and practice-scoped", async () => {
  for (const surgeryId of ["clinic_001", "clinic_002", "clinic_003"]) {
    expect(await admin.demoPatient.count({ where: { surgeryId, seedVersion: PATIENT_SEED } })).toBe(
      20,
    );
    const specs = patientSpecs(surgeryId, 20);
    expect(new Set(specs.map((p) => p.patientCode)).size).toBe(20);
    expect(new Set(specs.map((p) => p.dateOfBirth)).size).toBeGreaterThan(10);
    expect(specs.every((p) => p.fullName.startsWith("Demo "))).toBe(true);
  }
  const before = await admin.demoPrescription.count();
  await seedDatabase(adminUrl);
  expect(await admin.demoPrescription.count()).toBe(before);
  const response = await send("GET", "/api/patients?surgery_id=clinic_001&limit=50", undefined, {
    staff: maple,
  });
  expect(response.status).toBe(200);
  expect(
    (response.data.items as { surgery_id: string }[]).every((p) => p.surgery_id === "clinic_001"),
  ).toBe(true);
  expect(
    (await send("GET", "/api/patients?surgery_id=clinic_002", undefined, { staff: maple })).status,
  ).toBe(403);
  expect((await send("GET", "/api/patients", undefined, { worker: "clinic_001" })).status).toBe(
    403,
  );
  await expect(
    runtime.$executeRawUnsafe("UPDATE demo_prescriptions SET medication_label='changed' WHERE 1=0"),
  ).rejects.toThrow();
  await expect(
    admin.demoPatient.create({
      data: {
        id: randomUUID(),
        surgeryId: "clinic_001",
        patientCode: "DEMO-PINVALID01",
        fullName: "Demo Invalid",
        dateOfBirth: new Date("1980-01-01"),
        callbackId: "DEMO-INVALID01",
        medicalHistory: [],
        allergies: [],
        syntheticOnly: false,
      },
    }),
  ).rejects.toThrow();
});

test("patient lookup requires the complete identity and never discloses foreign/mismatched histories", async () => {
  const call = await create();
  const spec = patientSpecs("clinic_001", 20)[0]!;
  const body = {
    contract_version: "0.9.0",
    generation_id: call.generation,
    expected_revision: call.revision,
    patient_name: spec.fullName,
    date_of_birth: spec.dateOfBirth,
    patient_id: spec.patientCode,
  };
  for (const wrong of [
    { patient_name: "Demo Wrong" },
    { date_of_birth: "1980-01-01" },
    { patient_id: "DEMO-P2001" },
  ]) {
    const result = await send(
      "POST",
      `/api/calls/${call.id}/patient-lookup`,
      { ...body, ...wrong },
      { worker: "clinic_001" },
    );
    expect(result.status).toBe(201);
    expect(result.data.patient).toBeNull();
  }
  const key = randomUUID();
  const result = await send("POST", `/api/calls/${call.id}/patient-lookup`, body, {
    worker: "clinic_001",
    key,
  });
  expect(result.status).toBe(201);
  expect(result.data.patient).toMatchObject({
    synthetic_only: true,
    surgery_id: "clinic_001",
    patient_id: spec.patientCode,
  });
  expect(
    (
      await send("POST", `/api/calls/${call.id}/patient-lookup`, body, {
        worker: "clinic_001",
        key,
      })
    ).data,
  ).toEqual(result.data);
  expect(
    await admin.auditEvent.count({ where: { callId: call.id, eventType: "PATIENT_MATCHED" } }),
  ).toBe(1);
  expect(
    (await send("POST", `/api/calls/${call.id}/patient-lookup`, body, { worker: "clinic_002" }))
      .status,
  ).toBe(404);
});

test("actual voice-to-database patient workflows preserve confirmation, relationships and deduplication", async () => {
  const repo = fileURLToPath(new URL("../../../../", import.meta.url));
  const response = await send("GET", "/api/patients?surgery_id=clinic_001&limit=50", undefined, {
    staff: maple,
  });
  const patient = (response.data.items as { patient_id: string }[]).find(
    (p) => p.patient_id === "DEMO-P1001",
  );
  expect(patient).toBeDefined();
  // Fresh checkouts have no ignored repo tmp/ directory. Own an isolated fixture directory.
  const fixtureDirectory = await mkdtemp(join(tmpdir(), "caregate-patient-voice-"));
  const fixture = join(fixtureDirectory, "patient.json");
  try {
    await writeFile(fixture, JSON.stringify(patient), { flag: "wx" });
    const { stdout } = await promisify(execFile)(
      "uv",
      [
        "run",
        "--frozen",
        "--project",
        "services/ai-agent",
        "python",
        "scripts/patient-voice-db-check.py",
        "--synthetic-only",
        "--api-origin",
        base,
        "--patient-file",
        fixture,
      ],
      { cwd: repo, env: process.env, timeout: 90000 },
    );
    const report = JSON.parse(stdout) as {
      passed: boolean;
      cloud_requests: number;
      confirmed_http_replays: number;
      scenarios: { scenario: string; request_ids: string[] }[];
    };
    expect(report.passed).toBe(true);
    expect(report.cloud_requests).toBe(0);
    expect(report.confirmed_http_replays).toBe(5);
    expect(report.scenarios).toHaveLength(6);
    for (const scenario of report.scenarios)
      for (const id of scenario.request_ids) {
        const request = await admin.intakeRequest.findUniqueOrThrow({
          where: { id },
          include: { patient: true, appointment: true, repeatRequest: true },
        });
        expect(request.status).toBe("SUBMITTED");
        expect(request.patient?.syntheticOnly).toBe(true);
        expect(request.patient?.surgeryId).toBe("clinic_001");
        if (["APPOINTMENT", "BLOOD_TEST", "NEW_PATIENT"].includes(scenario.scenario)) {
          expect(request.appointment?.requestId).toBe(id);
          expect(request.appointment?.status).toBe("REQUESTED_DEMO");
          expect(request.appointment?.patientId).toBe(request.patientId);
        }
        if (scenario.scenario === "REPEAT_PRESCRIPTION")
          expect(request.repeatRequest?.status).toBe("AWAITING_DEMO_REVIEW");
        if (scenario.scenario === "NEW_PATIENT")
          expect(
            await admin.demoPrescription.count({ where: { patientId: request.patientId! } }),
          ).toBe(0);
      }
  } finally {
    await rm(fixture, { force: true });
    await rmdir(fixtureDirectory);
  }
}, 100000);

test("real Python retrieval worker answers within all three practice contexts and persists citations", async () => {
  const repo = fileURLToPath(new URL("../../../../", import.meta.url));
  const { stdout } = await promisify(execFile)(
    "uv",
    [
      "run",
      "--frozen",
      "--project",
      "services/ai-agent",
      "python",
      "scripts/retrieval-demo.py",
      "--api-origin",
      base,
    ],
    { cwd: repo, env: process.env, timeout: 45000 },
  );
  expect(JSON.parse(stdout)).toMatchObject({
    passed: true,
    practices: 3,
    restart_checked: true,
    clinical_validation: false,
  });
}, 50000);

test("forged patient lookup history and unconsented registration are rejected atomically", async () => {
  const call = await create();
  const spec = patientSpecs("clinic_001", 20)[0]!;
  const lookup = await send(
    "POST",
    `/api/calls/${call.id}/patient-lookup`,
    {
      contract_version: "0.9.0",
      generation_id: call.generation,
      expected_revision: call.revision,
      patient_name: spec.fullName,
      date_of_birth: spec.dateOfBirth,
      patient_id: spec.patientCode,
    },
    { worker: "clinic_001" },
  );
  expect(lookup.status).toBe(201);
  const body = dialogueBody(call);
  body.contract_version = "0.9.0";
  body.dialogue_state.schema_version = "0.9.0";
  body.dialogue_state.last_reply.contract_version = "0.9.0";
  body.dialogue_state.conversation = {
    surgery_id: "clinic_001",
    call_id: call.id,
    messages: [],
    policy_topic: null,
    demo_kind: null,
  };
  body.dialogue_state.patient_context = {
    lookup: lookup.data as never,
    new_patient_consent: false,
    generated_patient: null,
    lookup_fingerprint: null,
  };
  const forged = JSON.parse(JSON.stringify(body)) as DialogueCommit;
  forged.dialogue_state.patient_context!.lookup!.patient!.prescriptions[0]!.medication_label =
    "Demo invented medication";
  expect((await saveDialogue(call, forged)).status).toBe(400);
  const consentForgery = JSON.parse(JSON.stringify(body)) as DialogueCommit;
  consentForgery.dialogue_state.patient_context!.lookup = null;
  consentForgery.dialogue_state.patient_context!.new_patient_consent = true;
  expect((await saveDialogue(call, consentForgery)).status).toBe(400);
  expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(0);
  expect(await admin.intakeRequest.count({ where: { callId: call.id } })).toBe(0);
});

test("database foreign keys bind service records to the same patient as their intake", async () => {
  const call = await create();
  const patients = await admin.demoPatient.findMany({
    where: { surgeryId: "clinic_001", seedVersion: PATIENT_SEED },
    take: 2,
  });
  const request = await admin.intakeRequest.create({
    data: {
      id: randomUUID(),
      surgeryId: "clinic_001",
      callId: call.id,
      patientId: patients[0]!.id,
      intent: "APPOINTMENT",
      fields: draft().fields,
    },
  });
  await expect(
    runtime.demoAppointment.create({
      data: {
        id: randomUUID(),
        surgeryId: "clinic_001",
        patientId: patients[1]!.id,
        requestId: request.id,
        appointmentCode: "DEMO-A" + randomUUID().replaceAll("-", "").slice(0, 20),
        kind: "APPOINTMENT",
        requestedDate: new Date("2030-05-20"),
        requestedTime: "11:00",
        reason: "Fictional test",
        status: "REQUESTED_DEMO",
        syntheticOnly: true,
      },
    }),
  ).rejects.toThrow();
  expect(await admin.demoAppointment.count({ where: { requestId: request.id } })).toBe(0);
});

test("patient lookup stops after five failed identities and rejects stale generations", async () => {
  const call = await create();
  const body = {
    contract_version: "0.9.0",
    generation_id: call.generation,
    expected_revision: call.revision,
    patient_name: "Demo Unknown",
    date_of_birth: "1980-05-12",
    patient_id: "DEMO-P9999",
  };
  for (let i = 0; i < 5; i++)
    expect(
      (await send("POST", `/api/calls/${call.id}/patient-lookup`, body, { worker: "clinic_001" }))
        .status,
    ).toBe(201);
  expect(
    (await send("POST", `/api/calls/${call.id}/patient-lookup`, body, { worker: "clinic_001" }))
      .status,
  ).toBe(429);
  expect(
    await admin.auditEvent.count({
      where: { callId: call.id, eventType: "PATIENT_LOOKUP_FAILED" },
    }),
  ).toBe(5);
  expect(
    (
      await send(
        "POST",
        `/api/calls/${call.id}/claim`,
        {
          contract_version: "0.2.0",
          expected_revision: call.revision,
          new_generation_id: randomUUID(),
        },
        { worker: "clinic_001" },
      )
    ).status,
  ).toBe(201);
  expect(
    (await send("POST", `/api/calls/${call.id}/patient-lookup`, body, { worker: "clinic_001" }))
      .status,
  ).toBe(409);
});

test("a persisted patient workflow cannot downgrade to bypass identity checks", async () => {
  const call = await create();
  const body = dialogueBody(call);
  body.contract_version = "0.9.0";
  body.dialogue_state.schema_version = "0.9.0";
  body.dialogue_state.last_reply.contract_version = "0.9.0";
  body.dialogue_state.conversation = {
    surgery_id: "clinic_001",
    call_id: call.id,
    messages: [],
    policy_topic: null,
    demo_kind: null,
  };
  body.dialogue_state.patient_context = {
    lookup: null,
    new_patient_consent: false,
    generated_patient: null,
    lookup_fingerprint: null,
  };
  body.dialogue_state.state = "COLLECTING_NAME";
  Object.assign(body.dialogue_state.last_reply, {
    state: "COLLECTING_NAME",
    action: "ASK",
    template_id: "patient_question",
    response_text: "What is the fictional patient's full name?",
  });
  expect((await saveDialogue(call, body)).status).toBe(201);
  const downgraded = dialogueBody(call, body.requests, 2);
  downgraded.contract_version = "0.8.0";
  downgraded.dialogue_state.schema_version = "0.8.0";
  downgraded.dialogue_state.last_reply.contract_version = "0.8.0";
  downgraded.dialogue_state.conversation = body.dialogue_state.conversation;
  expect((await saveDialogue(call, downgraded)).data.error).toBe(
    "PATIENT_WORKFLOW_DOWNGRADE_REJECTED",
  );
  expect(await admin.conversationTurn.count({ where: { callId: call.id } })).toBe(1);
});
