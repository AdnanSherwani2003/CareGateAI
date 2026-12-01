# CareGate

Synthetic-data voice receptionist portfolio prototype. **Phase 7: release evaluation and manual data operations, candidate 0.7.0-rc.1.**

The text engine supports local BM25 handbook search, exact cited passages and missing/conflicting-policy fallbacks alongside intake and restart recovery. The interactive catalog is enabled for the synthetic demo using reviewed handbook revision 0.1.1. Safety remains synthetic-only pending clinical review. Optional browser voice uses self-hosted LiveKit and Deepgram speech. The staff console supports scoped review and a local simulated recovery inbox. Real bookings and SMS remain deferred. Do not enter patient data.

The [conversational upgrade](docs/conversation.md) adds an explicitly configured LLM planner for natural greetings, audio checks, contextual requests/corrections and local fictional examples. It retains controlled speech, exact cited policies and explicit confirmation. Hosted model setup is separate from the existing Deepgram key.

The [patient registry upgrade](docs/patient-registry.md) adds 20 stored fictional patients per practice, verified history lookup, and confirmed appointment, blood-test, repeat-prescription and cancellation requests in the existing database. Open `/staff` → **Fictional patients** to choose a demo identity. New fictional profiles require consent and final confirmation; nothing is booked, approved or communicated in the real world.

See [release readiness](docs/release-readiness.md) for the 50-case offline evaluation, bounded actual-audio results (10/12, two exceptions retained), manual backup/isolated restore/reset, portfolio walkthrough and remaining acceptance gates. See [the hazard register](docs/hazards.md) for risks and mitigations. No patient-facing or public release is approved.

Run an interactive offline exercise:

```sh
uv run --frozen --project services/ai-agent caregate-agent chat --synthetic-only
```

See [the retrieval guide](docs/retrieval.md) for source review, activation, evaluation and rollback. The [text-engine guide](docs/text-engine.md) covers backend mode and resume. Text mode requires no API key; speech setup is in [the voice guide](docs/voice.md).

## Base local text demo

```sh
docker compose up --build --wait --wait-timeout 240
uv sync --frozen --project services/ai-agent
uv run --frozen --project services/ai-agent python scripts/backend-demo.py
uv run --frozen --project services/ai-agent python scripts/dialogue-demo.py
uv run --frozen --project services/ai-agent python scripts/retrieval-demo.py
```

Open [CareGate](http://127.0.0.1:3000). Compose runs database migrations, role provisioning and the synthetic seed before API startup. See [backend access and API examples](docs/backend-api.md). No paid credentials are required.

## Native development and offline mocks

Install Node **24.14.0**, pnpm **11.25.0**, Python **3.13.15**, and [uv](https://docs.astral.sh/uv/getting-started/installation/). Docker is optional for native development. Run from the repository root:

```sh
pnpm install --frozen-lockfile
uv sync --frozen --project services/ai-agent
pnpm run doctor
```

Run the scripted pipeline:

```sh
uv run --frozen --project services/ai-agent caregate-agent demo --scenario routine-maple-hours
uv run --frozen --project services/ai-agent caregate-agent check-assets
```

Start the foundation API and web app in separate terminals:

```sh
pnpm dev:api
```

```sh
pnpm dev:web
```

Open [the development page](http://localhost:3000) for fictional practices and explicitly enabled voice controls; `/staff` opens the authenticated console. `dev:api` compiles TypeScript once and watches the generated JavaScript; rerun the command after editing API TypeScript. Use `pnpm build` for a production build.

`CAREGATE_MODE` defaults to `mock`. Other values fail startup. Core text mode needs no provider key; the separately opted-in voice worker loads its speech credentials privately from root `.env`. `.env.example` documents configuration; Compose loads root `.env` automatically. Native API processes use shell environment variables; NestJS does not automatically load root `.env`. Set DATABASE_URL for native persistence after starting the database/bootstrap. Without it, native foundation checks work but persistence is unavailable.

## Checks

```sh
pnpm check
pnpm build
pnpm test:backend
pnpm evaluate:release
uv run --frozen --project services/ai-agent pytest
uv run --frozen --project services/ai-agent ruff check services/ai-agent scripts
uv run --frozen --project services/ai-agent ruff format --check services/ai-agent scripts
uv run --frozen --project services/ai-agent mypy --config-file services/ai-agent/pyproject.toml services/ai-agent/src services/ai-agent/tests
uv run --frozen --project services/ai-agent python scripts/export-contracts.py --check
```

Browser tests require the Chromium test binary (a one-time download):

```sh
pnpm exec playwright install chromium
pnpm test:e2e
```

Generate a **mock contract smoke report**, not an AI/safety scorecard:

```sh
uv run --frozen --project services/ai-agent caregate-agent evaluate --output evaluations/reports/mock-results.json
```

The provider returns configured answers for exact fixture matches. A 12/12 smoke result only proves scripted wiring and contract compatibility. Text-to-speech mocks emit explicitly labelled text artifacts, not fabricated audio files.

## Containers

Start Docker Desktop's Linux engine first:

```sh
docker compose config --quiet
docker compose up --build --wait
```

Web: `127.0.0.1:3000`; API: `127.0.0.1:3001`; agent foundation health: `127.0.0.1:3002`.

Optional infrastructure for subsequent phases:

```sh
docker compose --profile infrastructure up --build --wait
```

MySQL is part of the default stack, with a named volume and loopback port 3307. The optional infrastructure profile additionally starts LiveKit, using development credentials and loopback-bound ports. Actual speech requires the separate native voice worker and explicit Deepgram setup; it consumes provider allowance. Core text mode remains free of provider calls.

Stop containers while preserving MySQL data:

```sh
docker compose --profile infrastructure down
```

See [the runbook](docs/runbook.md) for operation limits and [compatibility](docs/compatibility.md) for verification status.

## Repository

```text
apps/web/                Next.js foundation page and browser tests
apps/api/                NestJS auth/workflows, Prisma migrations, MySQL integration tests
services/ai-agent/       Python wire models, provider protocols, mocks, CLI, tests
packages/contracts/     Generated JSON Schema and TypeScript validators
knowledge-base/          Three fictional practices and versioned handbooks
evaluations/             Scripted fixtures and ignored generated reports
scripts/                 Contract export, asset generation, environment checks
docs/                    Architecture, decisions, requirements and runbook
```

## Contract changes

Python Pydantic models in `services/ai-agent/src/caregate_agent/contracts.py` and `dialogue_models.py` plus `retrieval_models.py` define the wire schema. Export the committed JSON Schema for TypeScript/Ajv:

```sh
uv run --frozen --project services/ai-agent python scripts/export-contracts.py
pnpm generate:openapi
```

Both languages run the same valid and invalid requests. Extra fields and type coercion are rejected. Schema checks do not provide authorization or semantic grounding; those remain explicit application responsibilities.

Synthetic fixture assets are committed. Regenerate only when intentionally changing examples:

```sh
uv run --frozen --project services/ai-agent python scripts/seed-fixtures.py
pnpm format
```

## Next milestone

Phase 5 adds real voice after provider/hardware and session-policy decisions. See [the milestone checklist](docs/implementation-status.md) and [open decisions](docs/open-decisions.md). Clinical review, real integrations and public exposure remain unresolved.

## Synthetic browser voice (Phase 5)

See [the voice guide](docs/voice.md) for the optional LiveKit/Deepgram setup, local launch commands, credit controls and manual acceptance. Base text mode still requires no speech credentials.

## Staff console and local hybrid retrieval (Phase 6)

Open [the staff workspace](http://127.0.0.1:3000/staff). See [staff-hybrid-recovery.md](docs/staff-hybrid-recovery.md) for seeded local accounts, the optional model download, zero-speech console fixtures, evaluation import and recovery behavior.
