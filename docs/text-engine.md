# Phase 3 — Synthetic text engine

Phase 4 extends this baseline with optional configured handbook retrieval, dialogue contract 0.4.0 and persisted evidence. See [retrieval.md](retrieval.md). The Phase 3 no-catalog fallback remains available for compatibility tests.

This milestone implements administrative dialogue through a local Python CLI and the authenticated NestJS backend. It uses a deterministic English intent parser; no LLM, speech SDK, API key or paid service is required. Use fictional inputs only. The user selected **synthetic-only, non-clinical stop messages** on 29 November 2026. D-01 clinical approval remains open.

## Run it

From the repository root, with Python/uv installed:

```sh
uv sync --frozen --project services/ai-agent
uv run --frozen --project services/ai-agent caregate-agent chat --synthetic-only
```

An offline exercise uses memory and explicitly says that nothing was sent to staff or stored in MySQL. Try `appointment and repeat prescription`, `Demo Alex`, `DEMO-LOCAL001`, `Tuesday`, `yes`, `yes`, `bye`. Each request requires its own confirmation. A supplied weekday is a preference, not an availability check or booking.

Scripted offline run:

```sh
uv run --frozen --project services/ai-agent caregate-agent chat --synthetic-only --script evaluations/fixtures/dialogue-demo.txt --json
```

For durable intake, start the Compose stack and set the public **local demo** credential in PowerShell:

```powershell
docker compose up --build --wait --wait-timeout 240
$env:CAREGATE_WORKER_TOKEN = 'caregate-worker-clinic_001-local-demo-only'
uv run --frozen --project services/ai-agent caregate-agent chat --synthetic-only --backend --surgery clinic_001
```

The CLI prints the call UUID. Resume it with `chat --synthetic-only --backend --resume <call-uuid>`. Resume claims a new worker generation, loads the saved prompt/queue, and fences out the previous worker. An ended or escalated call remains closed. Credentials for other seeded practices are documented in [backend-api.md](backend-api.md).

Run the complete Python → HTTP → MySQL demonstration:

```sh
uv run --frozen --project services/ai-agent python scripts/dialogue-demo.py
```

This creates three new synthetic calls: a two-request conversation with correction/restart/duplicate confirmation, an interrupted intake with a locked stop, and an opening-hours fallback followed by an agreed staff-review flag. It preserves existing data and sends no external messages.

## Processing and ownership

```text
Typed turn → strict input → synthetic safety rules
  stop → closed non-clinical template → atomic persistence
  routine → structured intent/field proposal → deterministic state machine
          → closed template + output validation → atomic persistence → display reply
```

Python owns dialogue planning and output selection. Provider proposals contain only supported intents, fictional fields, requested field removals and ADMIN/POLICY/UNKNOWN classification. They cannot supply a practice, action, database instruction or response text. The replaceable interface is `IntentProvider`; its initial implementation is `RuleIntentProvider`. No inference quality is claimed for the parser. Natural-language paraphrase support is deliberately limited; unsupported input offers staff review.

NestJS authenticates the worker, scopes the call to its practice, checks revision/generation and validates queue and confirmation invariants. MySQL commits the turn, draft changes, optional confirmation/submission, snapshot, operation receipt and audit in one transaction. Response text is released after acknowledgement and reloading authoritative state. The trusted worker owns template validation; the API independently enforces business invariants, rather than attempting to classify clinical language.

Dialogue writes use `POST /api/calls/{id}/dialogue` with contract **0.3.0** and a stable per-call/per-turn idempotency key. `GET /api/calls/{id}` includes the snapshot, requests and turns. Phase 2 endpoint contracts remain 0.2.0. Calls with a dialogue snapshot must use the dialogue endpoint for drafts, turns and submission, preventing legacy writes from invalidating a displayed confirmation. Generation claims and staff review remain permitted. See [OpenAPI](openapi.json).

## State and feature acceptance

| Component          | Implemented behavior / required invariant                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Intake             | APPOINTMENT, BLOOD_TEST, REPEAT_PRESCRIPTION, CANCELLATION. Fictional `Demo …` name and `DEMO-…` callback required; optional weekday. No DOB, real phone number or clinical details are intake fields.                                                                         |
| States             | READY → COLLECTING_NAME → COLLECTING_CALLBACK → AWAITING_CONFIRMATION; CORRECTING, OFFERING_HANDOFF, HANDOFF, COMPLETE and ESCALATED branches. ERROR is a local reconciliation state, never a successful checkpoint.                                                           |
| Multiple requests  | One ordered pending queue; identical pending intents are deduplicated. Shared fields populate pending requests only. Each completed request is immutable and confirmed separately.                                                                                             |
| Corrections        | Re-render confirmation after updates; `clear name`, `clear callback`, `clear day` remove pending fields. `no` never submits; only a fresh, standalone affirmative in confirmation state submits unchanged details.                                                             |
| Policy questions   | No identity collection. Until Phase 4, offer a staff-review flag and explicitly say a verified policy answer is unavailable. No fixture opening hours are passed off as retrieval.                                                                                             |
| Staff review       | Offer first, require affirmative consent, then persist HANDOFF_REQUESTED and end the call. This is a stored flag; no transfer, notification or real staff connection is claimed. Recovery consent remains false.                                                               |
| Synthetic stops    | Evaluate every new active turn before the proposal provider. Emergency-shaped, urgent or uncertain inputs lock escalation and end routine work without new intake or submission. Negated/history mentions stop as uncertain. Stop remains locked after restart.                |
| Advice / injection | Controlled refusal and staff-review offer, with no proposal call or model-supplied response text. Small engineering rules are not comprehensive detection.                                                                                                                     |
| Output             | Closed templates with validated fictional fields; unknown candidate output fails closed. No medical directions, clinical triage or claims of a completed booking. Trace carries safety/prompt/validator/provider versions.                                                     |
| Durability         | Acknowledged persistence precedes success output. Failed/unknown writes produce ERROR and freeze routine work. Reload/resume reconciles the authoritative snapshot. Exact latest-turn retries replay the saved response; changed ID reuse and out-of-order turns are rejected. |
| Bounds             | Eight total requests and 100 typed turns per synthetic conversation; 2,000 characters per transcript, 1,600 per reply, bounded HTTP retries/timeouts and a 1 MiB response limit. These are engineering limits, not reviewed voice policy.                                      |

## Validation and remaining gates

`pytest` covers the versioned 28-case routing corpus plus multi-turn intake, field correction/removal, queueing, terminal locks, provider/output failures, lost acknowledgements, replay and restart. Shared positive/negative JSON fixtures run through Pydantic and Ajv. `pnpm test:backend` tests actual MySQL transactions, rollback, tenant isolation, confirmation integrity, receipts, generation fencing and the real Python dialogue worker. CI runs these checks; it has not been executed remotely.

The routing corpus is a deterministic engineering regression set, not the independent 50-scenario release evaluation. Clinical rules and wording require review before any patient-facing use. The bounded parser is not an LLM evaluation. Practice grounding, speech, interruption handling, real handoff, recovery scheduling and the staff console belong to later milestones.

Missing decisions are tracked in [open-decisions.md](open-decisions.md). No access or paid-key intervention is needed for this milestone. Provider accounts/hardware, verified practice policies, clinical approval and public deployment access must be resolved when their respective phases begin.
