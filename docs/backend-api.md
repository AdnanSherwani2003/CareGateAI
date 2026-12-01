# Phase 2 backend

Phase 3 adds atomic dialogue commits and persisted snapshots. See [the text-engine guide](text-engine.md) and [current OpenAPI](openapi.json). Calls managed by the text engine must use its dialogue endpoint for turn, draft and submission writes.

## Start and exercise

```sh
docker compose up --build --wait --wait-timeout 240
uv sync --frozen --project services/ai-agent
uv run --frozen --project services/ai-agent python scripts/backend-demo.py
```

Compose starts MySQL, applies migrations, provisions the restricted role and seeds fictional identities before API startup. The Python example creates, checkpoints, confirms and submits one synthetic request through the real HTTP adapter. It prints IDs and `booked: false`. Each invocation creates a new example.

Web: `http://127.0.0.1:3000`. API/OpenAPI: `http://127.0.0.1:3001/api/openapi.json`. Native MySQL: loopback port 3307. With DATABASE_URL unset, native mock checks still run; persistence endpoints cannot succeed and readiness explicitly reports no database.

## Local fixture credentials

- Staff email: `{practice-slug}.{reception|admin}@caregate.test`, e.g. `maple-demo.reception@caregate.test`.
- Initial password: `CareGate-local-demo-only!1`. Configure DEMO_SEED_PASSWORD before first seed; existing passwords are preserved.
- Worker tokens: `caregate-worker-clinic_001-local-demo-only` through clinic_003. They expire after 30 days and are revocable in worker_credentials. Repeated seed does not extend expiry or reactivate them.
- Tokens/passwords above are public synthetic-demo values. No real services/accounts use them.

PowerShell read example:

```powershell
$staffSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$staffLogin = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3001/api/auth/login' -ContentType 'application/json' -Body '{"email":"maple-demo.reception@caregate.test","password":"CareGate-local-demo-only!1"}' -WebSession $staffSession
Invoke-RestMethod -Uri 'http://127.0.0.1:3001/api/intake-requests' -WebSession $staffSession
```

Staff mutations additionally need X-CSRF-Token from login and an Idempotency-Key UUID. Worker requests use Authorization: Bearer with the practice credential. The Python example defaults to clinic_001; CAREGATE_API_URL / CAREGATE_WORKER_TOKEN select another configured origin/credential.

## Routes

| Route                                                         | Access                | Behavior                                              |
| ------------------------------------------------------------- | --------------------- | ----------------------------------------------------- |
| POST /api/auth/login; GET /api/auth/me; POST /api/auth/logout | Login / staff         | Session, memberships, CSRF-protected revocation       |
| POST /api/calls                                               | Worker                | Create a synthetic practice-scoped call               |
| GET /api/calls                                                | Staff                 | Paginated assigned-practice calls                     |
| GET /api/calls/:id                                            | Assigned staff/worker | Rehydrate state, drafts and ordered turns             |
| PUT /api/calls/:id/checkpoint                                 | Worker                | Save progress with expected revision and generation   |
| POST /api/calls/:id/claim                                     | Worker                | Replace worker generation and invalidate stale writes |
| POST /api/calls/:id/events                                    | Worker                | Allowlisted turn/cancellation events                  |
| GET /api/calls/:id/events                                     | Assigned staff/worker | Paginated sequence-ordered audit                      |
| POST /api/intake-requests/:id/confirm                         | Worker                | Record caller confirmation of complete draft          |
| POST /api/intake-requests                                     | Worker                | Transactional CONFIRMED → SUBMITTED; never booking    |
| PATCH /api/intake-requests/:id                                | Staff + CSRF          | SUBMITTED → REVIEWED                                  |
| GET /api/intake-requests; GET /api/safety-events              | Staff                 | Paginated authorized records                          |

List parameters: page 1–9999, limit 1–50, optional authorized surgery_id. Event lists accept page/limit only. Results include has_more. Worker practice comes from credentials. All business mutations require a UUID Idempotency-Key. JSON inputs reject extra fields/coercion; bodies are capped at 16 KiB. Full request schemas and security schemes are in OpenAPI.

## State rules

Checkpoint requests contain contract_version 0.2.0, generation_id, expected_revision, status, escalation_locked, recovery_consent and requests. A request has request_id, supported intent and fields: patient_name, callback_id, preferred_day (explicit nulls allowed while drafting).

Upserts preserve omitted requests. Changed fields reset confirmation. Confirm with caller_confirmed=true against the returned revision, then submit against the next revision. Only complete synthetic fields can be confirmed. Submitted/reviewed records cannot be edited. Escalation must end routine work with no new drafts or recovery consent.

No acknowledgement means no commit claim: retry the identical operation/key or read current state. Replays return the original committed response, which can be older than current state. Python validates response schemas and correlation IDs and bounds transient retries.

## Real database verification

```sh
pnpm test:backend
```

The runner uses a separate caregate_test container/database on port 3308, applies migrations/grants/seed, runs HTTP/SQL tests, then stops that container without deleting data. It never truncates the demo DB. Coverage includes tenant/FK isolation, duplicate/concurrent writes, stale generations, confirmation invalidation, CSRF/expiry/logout, restart persistence, direct audit edit denial and forced audit-write failure with rollback.

OpenAPI is generated from canonical schemas and a route inventory. `pnpm generate:openapi` updates it; CI checks drift. Voice, intent classification, clinical rules, SMS recovery and the staff dashboard remain later milestones. Backup/retention objectives remain D-09 before the full portfolio release.

Phase 4 dialogue 0.4.0 adds policy pins, passages and retrieval traces to the same atomic endpoint. The API rejects cross-practice evidence, changed pins, mismatched hashes/text and answer-driven intake edits. Source membership is validated in the trusted Python worker; see [retrieval.md](retrieval.md). No additional database migration is required.

Dialogue 0.9 adds the [synthetic patient registry](patient-registry.md). Staff `GET /api/patients` is paginated and membership scoped. Worker `POST /api/calls/:id/patient-lookup` requires `PatientLookup`, a UUID idempotency key, the active generation/revision and all three identity fields. It returns `PatientLookupAck` with a verified profile or null; five failures exhaust that call's lookup allowance. The existing atomic dialogue endpoint validates the source receipt, identity, consent, fresh confirmation and linked records. A persisted 0.9 call cannot downgrade its contract to discard those protections. Two additive migrations introduce the patient/service tables; legacy requests are retained.
