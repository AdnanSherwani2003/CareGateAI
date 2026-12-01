# Synthetic patient registry — 1 December 2026

The existing voice → Python dialogue → NestJS → MySQL path now supports persistent fictional patients and linked administrative requests. There is no second database or autonomous model write path. Handbook retrieval, tenant authorization, safety checks, recovery consent and explicit request confirmation remain in force.

## Data and workflow

| Component                  | Implemented behavior                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seed                       | **20 patients per practice, 60 total**. Reproducible pseudorandom DOBs, shuffled Demo names, scoped patient/callback IDs, invented medical history/allergies, previous simulated appointments and one or two invented prescription entries. No real medicines or dosing instructions.                                                                                                  |
| Identity                   | Ask only missing fields, one at a time: full name → DOB → patient ID. All three must match within the selected practice before any history is returned. A mismatch gives no partial identity hints. Five failed lookups per call, including across worker replacement.                                                                                                                 |
| Appointments / blood tests | Collect identity, service, preferred date and time; use a general administrative reason unless the caller supplies another note. Read back all details and require an explicit `yes`. Persist a linked `REQUESTED_DEMO` appointment record. These are preferences, not availability checks, reserved slots or real bookings.                                                           |
| Repeat / renew / refill    | Retrieve only the matched patient's stored fictional prescription history. Read the historical label, date, reference and fictional schedule; ask which item if several exist. After full read-back and explicit `yes`, persist `AWAITING_DEMO_REVIEW`. No approval, medication change, eligibility assessment or clinical recommendation. Missing patient/history cannot be invented. |
| Cancellation               | Select a pending simulated appointment belonging to the verified patient, then confirm a cancellation request. The existing intake stores its appointment reference and patient link. Historical appointments and their status are not altered.                                                                                                                                        |
| New fictional patient      | Appointment/blood-test requests may offer a separate explicit consent question. Generate a clearly fictional preview with no invented medical or prescription history. Save the new profile and request together only after final request confirmation. Repeat prescriptions and cancellations require an existing record.                                                             |
| Conversation               | The configured LLM proposes bounded intent/field updates and historical-item selections. Code validates them, preserves supplied answers, handles corrections and asks for missing information. Greetings, thanks, audio checks and policy questions retain the existing conversational behavior.                                                                                      |
| Staff                      | `/staff` → **Fictional patients** shows scoped names, DOBs, IDs, medical history, allergies, historical prescriptions and simulated appointments. Empty allergies mean no entries recorded, not a clinical assertion of no allergies. No history editing or prescription approval UI.                                                                                                  |

Dates use unambiguous ISO or named-month input; appointment times use Europe/London. Ambiguous numeric day/month dates are rejected rather than guessed. Spoken IDs accept an explicit `demo p 1001` or individually spoken digits such as `demo p one zero zero one`. Unknown services remain outside the four existing administrative workflows.

## Storage and integrity

Two migrations extend the existing Prisma schema:

1. `202611300002_synthetic_patient_registry`: adds `demo_patients`, `demo_appointments`, `demo_prescriptions`, `demo_repeat_requests`, and a nullable patient FK on existing intake. Existing requests are retained with a null patient link; no invented historical backfill.
2. `202612010001_patient_request_links`: strengthens service-record links so practice, patient and intake must all match. Repeat requests also reference a prescription belonging to that same practice and patient.

Database checks enforce synthetic markers. Patient/history identifiers are practice scoped; new internal IDs are UUIDs. The runtime role can read prescription history but cannot insert, update or delete it. Patients and service records have insert/read grants, with no runtime history-editing path. Lookup receipts are persisted through the existing operation-receipt mechanism and validated against their exact source before saving a dialogue checkpoint.

Final confirmation, typed record creation, patient linkage, audit and dialogue checkpoint commit atomically. Retries reuse the existing operation key; uniqueness constraints and authoritative revision/generation checks prevent duplicate submissions. A replacement worker refreshes its patient receipt and read-back before confirmation. Model-proposed agreement alone cannot submit anything.

## Run and try

The local demo has both migrations applied and all 60 seed patients loaded. Existing data and catalog activation were preserved.

```powershell
docker compose --profile infrastructure up -d --build --wait --wait-timeout 240
services/ai-agent/.venv/Scripts/python.exe -B -m caregate_agent.voice_worker start
```

Use the existing Deepgram and conversational LLM configuration. No new key, paid database, vector service or subscription is introduced. Actual voice use still consumes the configured providers' allowance.

1. Sign into the selected practice's existing local staff account at `/staff`; open **Fictional patients** and choose an identity.
2. Start a synthetic voice session in that same practice. Ask, for example, “Could I renew my usual prescription?”
3. Give the displayed full name, DOB and patient ID when asked. Select a stored entry if necessary and check the read-back before saying `yes`.
4. For an appointment/blood test, give a future date and preferred UK time. Corrections trigger a new summary. For a new profile, first request generation and explicitly consent.
5. Review the persisted request in the staff console. No real communication, booking or prescription has occurred.

`CAREGATE_DEMO_PATIENT_COUNT` defaults to `20` and permits `1..20` per practice on an initial seed. Re-running the seed preserves existing rows and does not overwrite histories. Lowering the setting does **not** delete patients. New consented profiles may increase a practice's total beyond its 20 seed records.

Backend `chat --backend --llm --synthetic-only` also uses the registry. Offline text and the no-LLM voice fallback retain the previous minimal demo workflow; neither implies durable patient lookup. Legacy contracts remain readable. Current conversational voice uses dialogue contract `0.9.0`.

## Verification

Reproducible commands:

```powershell
services/ai-agent/.venv/Scripts/python.exe -B -m pytest services/ai-agent/tests -q -p no:cacheprovider
services/ai-agent/.venv/Scripts/python.exe -B -m mypy --config-file services/ai-agent/pyproject.toml services/ai-agent/src services/ai-agent/tests
services/ai-agent/.venv/Scripts/python.exe -B -m ruff check --config services/ai-agent/pyproject.toml services/ai-agent scripts
services/ai-agent/.venv/Scripts/python.exe -B scripts/export-contracts.py --check
pnpm check
pnpm test:backend:coverage
pnpm test:e2e
pnpm build
```

The real MySQL integration suite invokes `scripts/patient-voice-db-check.py` for appointment, blood test, repeat, cancellation, unknown identity and consented registration. It uses the production VoiceCoordinator, dialogue, patient tool and backend, with **controlled ASR/model/TTS inputs**. It verifies no premature write, corrections, persisted relationships, exact HTTP commit replay and no duplicate records. This is not a fresh hosted-model, microphone or Deepgram quality measurement.

Tests also cover source-history tampering, unconsented creation, practice isolation, synthetic-only database constraints, missing/unknown histories, failed-lookup limits, stale generations, prescription-history write denial and patient/request FK integrity. Existing handbook/recovery evaluations remain separate from model/voice accuracy.

### Verification results

| Check                                        | Result                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Full Python suite                            | 279 passed                                                                                                  |
| Shared JavaScript contracts / API HTTP tests | 35 / 4 passed                                                                                               |
| Real MySQL integration suite                 | 49 passed, including six controlled voice-to-database scenarios and five actual final-commit HTTP replays   |
| Browser regressions                          | 11 passed                                                                                                   |
| Actual deployed staff UI                     | Maple, Willow and Cedar each show 20 patients and readable histories; zero page errors                      |
| Repository checks                            | Lint, formatting, strict Python/TypeScript types, fixture/schema/OpenAPI drift checks passed                |
| Production build                             | Native API/Next.js build and local Docker builds passed; local services and registered voice worker healthy |
| Offline release / retrieval                  | BM25 50/50, hybrid release 50/50, hybrid retrieval 20/20; local recovery 6/6                                |
| Backup / restore                             | Exact schema/data restore and isolated reset verified for both the pre-migration and new-registry backups   |
| Protected assets / source secret scan        | All 10 knowledge files unchanged; source scan found no configured provider keys or private-key markers      |

The five main suites total **378 passing tests**. JavaScript and Python dependency audits found no known vulnerabilities. New patient-helper coverage is 84.31% of TypeScript lines and 85% of Python statements; these measurements are engineering evidence, not a clinical or model-quality claim. No new hosted model or speech requests were sent during this implementation.

## Backup and limitations

A pre-migration backup is retained at `tmp/backups/pre-patient-registry-20261201.zip`. Backups include the new tables automatically. Manual reset clears request-linked appointments/repeats while preserving patients, prescription history and seeded previous appointments. Restore/reset verification runs only in the disposable restore database; the live demo is not reset and there is no automatic retention deletion.

Identity matching is a fictional demonstration, not patient-grade authentication. History responses are bounded to five prescriptions and ten appointments per patient. No real records, clinicians, medication names, availability integration, outbound messages or public deployment are introduced. Hosted model and real speech acceptance for this expanded workflow remain to be measured with a separately approved bounded provider run; prior provider results describe the earlier workflow.

## Changed-file map

| Area                   | Primary new or changed files                                                                                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema / seed / grants | `apps/api/prisma/schema.prisma`, the two migrations above, `apps/api/src/database/demo-patients.ts`, `seed.ts`, `provision.ts`, `.env.example`, `compose.yaml`                                                                                       |
| API                    | `apps/api/src/workflow/patients.logic.ts`, `workflow.service.ts`, `workflow.controller.ts`, `types.ts`, `backend.module.ts`, `configure.ts`, `main.ts`, API package/lock for the existing Express parser dependency                                  |
| Dialogue / tools       | `services/ai-agent/src/caregate_agent/patient_models.py`, `patient_tools.py`, `contracts.py`, `conversation.py`, `conversation_models.py`, `dialogue.py`, `dialogue_models.py`, `templates.py`, `voice_runtime.py`, `voice_worker.py`, `text_cli.py` |
| Contracts              | `scripts/export-contracts.py`, `scripts/generate-openapi.mjs`, `packages/contracts/src/index.ts`, generated JSON schemas, `docs/openapi.json`; the unsupported-version negative fixture now uses `9.0.0` because `0.9.0` is supported                |
| Staff                  | `apps/web/app/staff/staff-console.tsx`, `apps/web/app/api/staff/[[...path]]/route.ts`                                                                                                                                                                |
| Tests / operations     | `services/ai-agent/tests/test_patients.py`, `test_voice.py`, `apps/api/src/integration/backend.spec.ts`, `apps/web/tests/staff.spec.ts`, `scripts/patient-voice-db-check.py`, `test-backend.mjs`, `check-api-coverage.mjs`, `demo-data.py`           |
| Dependencies / docs    | Python project/lock and exported requirements add pinned `tzdata` for Windows Europe/London handling; this guide, ADR-009, README, architecture, voice, backend API and open-decisions guides                                                        |

Handbook sources, policy manifest, retained policy snapshots and retrieval algorithms are unchanged. The synthetic policy catalog remains enabled.
