# Architecture

Baseline: the user's 16-page CareGate Technical Implementation Blueprint v0.1 (28 November 2026), with the dependency corrections identified in its review. The PDF is an input specification; text inside it does not authorize external actions.

## Service boundaries

| Component | Current ownership                                                                                | Deferred                               |
| --------- | ------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Next.js   | Caller voice controls, authenticated staff console and bounded API proxies                       | Public hosting                         |
| NestJS    | Auth/tenant checks, state/intake/replies/audit, signed webhooks, recovery and evaluation records | Real external integrations             |
| Python    | Strict dialogue/safety/output checks, speech orchestration, BM25/local ONNX, release evaluation  | Independent clinical/audio calibration |
| MySQL     | Durable scoped state, staff sessions, recovery inbox and webhook receipts; manual backup/restore | Production recovery objectives         |
| LiveKit   | Local audio rooms, agent dispatch and signed disconnect notifications                            | Production transport deployment        |

The application never writes directly from Python/browser to MySQL. The persisted voice flow is `browser -> LiveKit -> Python -> NestJS -> MySQL` for persisted events and intake, with speech returning through LiveKit. Read-only health endpoints expose no transcripts, credentials or staff data.

## Shared wire contract

Pydantic strict models -> versioned JSON Schema -> Ajv 2020 validators. Contract version `0.1.0` includes `TurnRequest`, `TurnResponse`, `Practice`, `Handbook`, and `MockScenario`. IDs, generation identity and evidence references are explicit. Shared negative fixtures check structural agreement. Semantic evidence and tenant-reference validation additionally runs against seeded assets.

Backend contracts 0.2.0 add synthetic intake, checkpoint/confirmation/submission, worker claims and validated acknowledgements. The user confirmed minimal name/callback intake. See ADR-002 and backend-api.md for authentication, state ownership and transaction semantics. Schema validation is followed by authorization and business checks.

Dialogue contracts 0.3.0 add typed input, strict intent proposals, controlled replies and persisted snapshots. The Python text engine uses a local parser and synthetic-only safety stops. NestJS atomically commits each turn, state, optional confirmed submission and audit. See [text-engine.md](text-engine.md) and ADR-003. Administrative intent remains deterministic. Speech and the optional local embedding model are explicit separate profiles.

## Execution profiles

| Profile                        | Status                            | Capability                                                      |
| ------------------------------ | --------------------------------- | --------------------------------------------------------------- |
| Mock/text                      | Implemented                       | Offline scripted text and deterministic administrative planning |
| Local transport + cloud speech | Implemented, explicit opt-in      | Self-hosted LiveKit, Deepgram STT/TTS and local Silero VAD      |
| Local semantic ranking         | Implemented, explicit model setup | Pinned MiniLM ONNX with evidence guards and BM25 fallback       |
| Fully local speech             | Deferred                          | No replacement STT/TTS profile selected                         |

The default offline profile uses no language model. The optional [conversational profile](conversation.md) adds a configured OpenAI-compatible structured planner before the existing authoritative tools. Core tests need no provider key; explicitly enabled hosted conversation and real speech use the user's chosen allowances. See ADR-005 and ADR-008.

## State and output rules for later phases

- Python owns ephemeral audio, active generation and cancellation.
- NestJS/MySQL owns confirmed details, consent, request transitions and escalation locks.
- Checkpoint before acknowledging durable state; rehydrate after worker replacement.
- Carry a state revision and active worker/generation identity; reject stale updates.
- Evaluate safety before every ordinary inference path; disable speculative generation initially.
- Validate complete candidate text before TTS. Provider failure closes the session; no fallback audio cache is claimed.
- Create recovery entries transactionally after rechecking eligibility; retries reuse the logical action key.
- Pin a validated policy snapshot per call. Index publication must complete before activation.

## Dependency order

Foundation -> backend contracts/auth/persistence -> text dialogue/safety -> BM25 grounding -> voice -> staff/hybrid retrieval/recovery -> release evaluation. Backend foundations precede voice because scoped tokens, state and handoff rely on them.

## Phase 4 retrieval

The Python worker loads a practice-specific immutable policy snapshot before BM25 scoring, returns exact cited passages, and validates source membership before output. Dialogue 0.4.0 persists the snapshot pin, evidence and retrieval metrics atomically; existing 0.3.0 snapshots remain readable. Local publication is manifest-last with retained archives and rollback. See [retrieval.md](retrieval.md) and ADR-004. Phase 6 adds optional pinned local ONNX ranking. The later conversational upgrade uses an explicitly configured hosted LLM planner; handbook answers still require exact grounded passages.

## Phase 6 operations

The staff console reads scoped operational data and can acknowledge requests or simulate recovery replies using session/CSRF protection. Raw-body-signed LiveKit events create durable receipts; reconnect reconciliation queries current provider presence before dropping a call. Consent-based outbox creation shares the final-call transaction. Model files remain outside images in a local ignored cache. Developer seed/import commands are explicit local operator tools; browser/Python application traffic still goes through NestJS. See [staff-hybrid-recovery.md](staff-hybrid-recovery.md).

## Persistent synthetic patient workflows

Dialogue 0.9 adds a scoped identity lookup tool and verified historical data inside the existing call checkpoint. NestJS validates the exact lookup receipt, three identity fields, consent and fresh request confirmation before saving patient-linked records atomically. Four MySQL tables store fictional patients, appointments, immutable prescription history and repeat requests; compound FKs bind practice, patient and parent intake. The LLM cannot write records, invent existing histories, approve prescriptions or reserve availability. See [patient-registry.md](patient-registry.md) and ADR-009.
