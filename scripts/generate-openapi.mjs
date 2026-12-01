import { readFile, readdir, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const schemas = {};
function convert(value) {
  if (Array.isArray(value)) return value.map(convert);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== "$defs")
        .map(([k, v]) => [
          k,
          k === "$ref" && typeof v === "string"
            ? v.replace("#/$defs/", "#/components/schemas/")
            : convert(v),
        ]),
    );
  return value;
}
for (const file of (await readdir(new URL("packages/contracts/schemas/", root))).sort()) {
  if (!file.endsWith(".json")) continue;
  const schema = JSON.parse(
    await readFile(new URL("packages/contracts/schemas/" + file, root), "utf8"),
  );
  for (const [name, definition] of Object.entries(schema.$defs ?? {}))
    schemas[name] = convert(definition);
  schemas[file.slice(0, -5)] = convert(schema);
}
const paths = {};
const id = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string", pattern: "^[a-f0-9-]{36}$" },
};
const key = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  schema: { type: "string", pattern: "^[a-f0-9-]{36}$" },
};
function operation(path, method, { schema, response, role, description, status = 200 }) {
  const write = !["get", "head"].includes(method);
  const parameters = [
    ...(path.includes("{id}") ? [id] : []),
    ...(write &&
    role !== "public" &&
    !path.startsWith("/api/auth/") &&
    !path.startsWith("/api/voice/worker/") &&
    !path.startsWith("/api/sms/") &&
    path !== "/api/console/evaluations"
      ? [key]
      : []),
    ...(write && role === "staff"
      ? [{ name: "X-CSRF-Token", in: "header", required: true, schema: { type: "string" } }]
      : []),
  ];
  const op = {
    summary: description,
    security:
      role === "public"
        ? []
        : role === "either"
          ? [{ StaffSession: [] }, { WorkerToken: [] }]
          : role === "staff"
            ? [{ StaffSession: [] }]
            : [{ WorkerToken: [] }],
    parameters,
    responses: Object.fromEntries(
      [status, 400, 401, 403, 404, 409, 413, 429, 503].map((code) => [
        String(code),
        {
          description:
            code === status
              ? "Committed result / authorized data"
              : "Sanitized error; reconcile failed writes using the same operation key",
          content: {
            "application/json": {
              schema:
                code === status && response
                  ? { $ref: "#/components/schemas/" + response }
                  : { type: "object" },
            },
          },
        },
      ]),
    ),
  };
  if (schema)
    op.requestBody = {
      required: true,
      content: { "application/json": { schema: { $ref: "#/components/schemas/" + schema } } },
    };
  if (
    method === "get" &&
    [
      "/api/calls",
      "/api/intake-requests",
      "/api/patients",
      "/api/safety-events",
      "/api/calls/{id}/events",
      "/api/console/recovery",
      "/api/console/evaluations",
    ].includes(path)
  ) {
    parameters.push(
      ...["page", "limit"].map((name) => ({
        name,
        in: "query",
        required: false,
        schema: { type: "integer", minimum: 1, maximum: name === "limit" ? 50 : 9999 },
      })),
    );
    if (!path.includes("{id}"))
      parameters.push({
        name: "surgery_id",
        in: "query",
        required: false,
        schema: { type: "string" },
      });
  }
  (paths[path] ??= {})[method] = op;
}
operation("/api/auth/login", "post", {
  schema: "StaffLogin",
  role: "public",
  status: 201,
  description:
    "Sign in to a seeded synthetic staff account; returns CSRF token and HttpOnly session cookie",
});
operation("/api/auth/me", "get", { role: "staff", description: "Read current active memberships" });
operation("/api/auth/logout", "post", {
  role: "staff",
  status: 201,
  description: "Revoke the current server-side session",
});
operation("/api/calls", "post", {
  schema: "CallCreate",
  response: "CallState",
  role: "worker",
  status: 201,
  description: "Create a synthetic call within the credential's practice",
});
operation("/api/calls", "get", { role: "staff", description: "List authorized practice calls" });
operation("/api/calls/{id}", "get", {
  response: "CallDetail",
  role: "either",
  description: "Rehydrate persisted state, drafts and transcript turns",
});
operation("/api/calls/{id}/dialogue", "post", {
  schema: "DialogueCommit",
  response: "DialogueAck",
  role: "worker",
  status: 201,
  description:
    "Atomically save a synthetic text turn, dialogue state, optional confirmed intake and audit",
});
operation("/api/calls/{id}/checkpoint", "put", {
  schema: "CheckpointRequest",
  response: "CallState",
  role: "worker",
  description:
    "Save versioned progress; omitted requests are preserved; corrections invalidate confirmation",
});
operation("/api/calls/{id}/claim", "post", {
  schema: "ClaimRequest",
  response: "CallState",
  role: "worker",
  status: 201,
  description: "Replace active worker generation using optimistic revision",
});
operation("/api/calls/{id}/events", "post", {
  schema: "CallEventRequest",
  role: "worker",
  status: 201,
  description: "Record a permitted turn/cancellation event; cannot forge business events",
});
operation("/api/calls/{id}/events", "get", {
  role: "either",
  description: "Read paginated audit events ordered by per-call sequence",
});
operation("/api/intake-requests", "get", {
  role: "staff",
  description: "List authorized practice intake requests",
});
operation("/api/patients", "get", {
  role: "staff",
  description: "List authorized synthetic patients and read-only fictional histories",
});
operation("/api/calls/{id}/patient-lookup", "post", {
  schema: "PatientLookup",
  response: "PatientLookupAck",
  role: "worker",
  status: 201,
  description:
    "Verify all three fictional identity fields within the call practice; five failures per call",
});
operation("/api/intake-requests/{id}/confirm", "post", {
  schema: "ConfirmRequest",
  response: "ConfirmAck",
  role: "worker",
  status: 201,
  description: "Record caller confirmation of complete fictional intake",
});
operation("/api/intake-requests", "post", {
  schema: "SubmitRequest",
  response: "SubmitAck",
  role: "worker",
  status: 201,
  description: "Atomically submit confirmed intake and its audit; never a booking",
});
operation("/api/intake-requests/{id}", "patch", {
  schema: "ReviewRequest",
  role: "staff",
  description: "Acknowledge submitted intake within assigned practice",
});
operation("/api/safety-events", "get", {
  role: "staff",
  description: "List persisted escalation events; no clinical rule evaluation is implied",
});
operation("/api/voice/status", "get", {
  role: "public",
  description: "Voice configuration only; worker readiness is not inferred",
});
for (const [path, schema, response] of [
  ["/api/voice/sessions", "VoiceSessionCreate", "VoiceJoin"],
  ["/api/voice/sessions/{id}/token", "VoiceSessionProof", "VoiceJoin"],
  ["/api/voice/sessions/{id}/end", "VoiceSessionEnd", "VoiceAck"],
  ["/api/voice/worker/{id}/claim", "VoiceWorkerClaim", "VoiceContext"],
  ["/api/voice/worker/{id}/observations", "VoiceObservation", "VoiceAck"],
  ["/api/voice/worker/{id}/end", "VoiceWorkerEnd", "VoiceAck"],
])
  operation(path, "post", {
    schema,
    response,
    role: path.includes("/worker/") ? "worker" : "public",
    status: 201,
    description: "Synthetic voice control; proof or practice-scoped worker authentication required",
  });
for (const resource of ["overview", "policies", "recovery", "evaluations"])
  operation(`/api/console/${resource}`, "get", {
    role: "staff",
    description: `Read tenant-scoped ${resource}; no clinical or delivery claims`,
  });
operation("/api/console/evaluations", "post", {
  role: "worker",
  schema: "EvaluationRecord",
  status: 201,
  description: "Record immutable tenant-scoped developer evaluation counts",
});
operation("/api/sms/{id}/reply", "post", {
  role: "staff",
  schema: "RecoveryReply",
  status: 201,
  description: "Simulate YES/STOP/unknown in the local recovery inbox; never sends SMS",
});
operation("/api/webhooks/livekit", "post", {
  role: "public",
  status: 201,
  description:
    "Verify LiveKit JWT and raw-body hash; durable replay protection and provider-checked disconnect grace",
});
for (const resource of ["overview", "policies"])
  paths[`/api/console/${resource}`].get.parameters.push({
    name: "surgery_id",
    in: "query",
    required: false,
    schema: { type: "string" },
  });
paths["/api/webhooks/livekit"].post.security = [{ LiveKitWebhookSignature: [] }];
paths["/api/webhooks/livekit"].post.requestBody = {
  required: true,
  content: { "application/webhook+json": { schema: { type: "object" } } },
  description:
    "Verify the original bytes before trusting the parsed SDK event; Authorization contains the signed JWT with its raw-body SHA-256 claim.",
};
const document = {
  openapi: "3.1.0",
  info: { title: "CareGate synthetic backend", version: "0.6.0" },
  servers: [{ url: "http://127.0.0.1:3001" }],
  paths,
  components: {
    securitySchemes: {
      LiveKitWebhookSignature: {
        type: "apiKey",
        in: "header",
        name: "Authorization",
        description:
          "LiveKit-signed JWT carrying the SHA-256 hash of the original request bytes; not a staff or worker credential",
      },
      StaffSession: { type: "apiKey", in: "cookie", name: "caregate_session" },
      WorkerToken: {
        type: "http",
        scheme: "bearer",
        description: "Opaque, expiring, revocable practice-scoped worker token",
      },
    },
    schemas,
  },
};
const output = JSON.stringify(document, null, 2) + "\n";
const target = new URL("docs/openapi.json", root);
if (process.argv.includes("--check")) {
  if ((await readFile(target, "utf8")) !== output)
    throw new Error("Stale OpenAPI artifact; run pnpm generate:openapi");
} else await writeFile(target, output);
console.log("OpenAPI artifact is current.");
