# Implementation status

## Phase 1 — Foundation

- [x] Next.js, NestJS and Python repository layout.
- [x] Pinned direct dependencies and JavaScript/Python lockfiles.
- [x] Strict canonical wire schemas with cross-language positive/negative examples.
- [x] Exact-match STT/LLM/TTS mock adapters; explicit non-audio output.
- [x] Three fictional practices, distinct opening hours and versioned policy sections.
- [x] Twelve scripted fixtures, asset reference checks and mock smoke CLI.
- [x] API health/capabilities, web scope disclosure and actual API check.
- [x] Compose foundation services plus optional MySQL/LiveKit infrastructure.
- [x] CI definition, setup documentation, ADR and open-decision register.
- [x] Validate foundation container startup on a running Docker Linux engine.

See `docs/compatibility.md` for executed checks and current limitations. An unchecked infrastructure verification must not be described as passing.

## Phase 2 — Backend essentials

- [x] User-confirmed minimal intake and documented local session/role decisions.
- [x] Prisma migrations and repeatable synthetic database seed.
- [x] Staff sessions, CSRF and practice membership enforcement.
- [x] Worker authentication and scoped call context; room tokens remain voice work.
- [x] Call checkpoints, version checks and restart rehydration.
- [x] Confirmed transactional submission, receipts and ordered audit.
- [x] Runtime audit UPDATE/DELETE denial; separate migration/provision role.
- [x] Retry, concurrent/duplicate writes, forced rollback and tenant/FK tests.
- [x] Python worker HTTP adapter and generated OpenAPI.
- [x] Final Compose/browser verification and Python-to-NestJS demo recorded in compatibility notes.

## Phase 3 — Synthetic text dialogue

- [x] Explicit synthetic-only CLI, offline and durable backend modes.
- [x] Deterministic administrative proposal provider with strict schema validation.
- [x] Four intents, ordered multiple-request queue and shared fictional fields.
- [x] Corrections, field removals and per-request fresh confirmation.
- [x] Non-clinical synthetic stops before provider calls; persistent escalation lock.
- [x] Advice/injection refusals and consented staff-review flag.
- [x] Closed response templates and version traces.
- [x] Atomic dialogue/turn/intake/audit writes, receipt replay and generation fencing.
- [x] Restart/duplicate/error handling and actual Python-to-MySQL dialogue integration.
- [x] Cross-language fixtures, regression coverage, documentation and local deployment checks.

Clinical approval remains a gate for real patient-facing behavior. See [the Phase 3 guide](text-engine.md).

## Phase 4 - Local policy retrieval

- [x] Strict bounded JSON ingestion, stable chunks and repeatable snapshots.
- [x] BM25 with tenant filtering before search and exact cited passages.
- [x] No-support/conflicting-source fallback and source-content controls.
- [x] Safety bypass, evidence validation and pending-intake preservation.
- [x] Atomic local publication, retained archives, call pinning and rollback.
- [x] Persisted evidence/metrics and backward-readable dialogue contracts.
- [x] Initial 20-case fixture evaluation and actual worker/API/MySQL checks.
- [x] Reviewed/revised 0.1.1 handbooks activated for the synthetic demo with user approval on 29 November 2026.

See [retrieval.md](retrieval.md). Embeddings/hybrid retrieval and staff policy administration remain later work.

## Phase 5 - Synthetic browser voice

- [x] User-selected LiveKit/Deepgram dependencies and explicit key/credit opt-in.
- [x] Durable sessions, scoped short-lived tokens, proof authorization and trusted dispatch.
- [x] Partial/final ASR, conservative normalization and original transcript auditing.
- [x] Existing safety/confirmation/citation boundaries before validated TTS output.
- [x] Interruption fencing, serialized persistence, hangup and bounded session lifecycle.
- [x] Browser consent, practice selection, microphone denial, mute and audio controls.
- [x] Offline regression tests and real-provider audio-file connectivity check.
- [x] User confirmed microphone capture and speaker/headphone playback on 30 November 2026; human-audible latency benchmarks remain D-06.

See [voice.md](voice.md) for startup, controls, measurement definitions and manual acceptance.

## Phase 6 - Staff console, hybrid retrieval and simulated recovery

- [x] User-approved pinned local ONNX MiniLM and synthetic recovery consent/reply wording.
- [x] Staff sign-in/session/CSRF proxy, scoped overview, lists, review and call detail.
- [x] Persisted validated assistant replies, citations, ordered audit and file-managed policy views.
- [x] Local RRF ranking with unchanged evidence/support/tenant guards and versioned trace.
- [x] Versioned consent, signed raw-body webhooks and provider-checked reconnect grace.
- [x] Transactional simulated outbox, ineligible skips, deduplication and final STOP opt-out.
- [x] Immutable scoped evaluation records and reproducible zero-speech console seed.
- [x] Final browser/deployment evidence: 314 automated tests, 20-case actual-model regression, real local webhook recovery and actual staff UI flow.

See [staff-hybrid-recovery.md](staff-hybrid-recovery.md).

## Phase 7 - Evaluation and release readiness

- [x] Versioned 50-case offline release evaluator with exact category counts and failure reporting.
- [x] BM25 and actual cached MiniLM reports, each 50/50 developer fixture agreement.
- [x] User-approved bounded actual audio run: 12 cases, 43.44 seconds reserved input, 10 passed; exceptions retained.
- [x] Worker timing percentiles with denominators; physical mic/speaker confirmation recorded separately.
- [x] User-selected manual backup/reset policy; real isolated restore and disposable reset verification.
- [x] Dependency audit fixes, source/browser secret check, coverage reporting and CI definitions.
- [x] Hazard register, release walkthrough, operational checklist and checksum-verified source packaging.
- [ ] Complete voice acceptance: Willow client audio evidence and split-injection/timing case remain open.
- [ ] Independent label/clinical review, human-audible benchmarks, public hosting and ownership/signing decisions.

See [release-readiness.md](release-readiness.md). Implemented release tooling does not imply all voice/clinical release gates passed.

## Conversational receptionist upgrade — dialogue 0.8

- [x] Diagnosed regex-only intent planning as the greeting/audio-check failure source.
- [x] Explicitly configured OpenAI-compatible LLM with scoped context and bounded structured output.
- [x] Conversational social acts, paraphrases, corrections, clarifications and durable bounded history.
- [x] Local fictional patient/doctor/slot/ID examples; patient choice fills only a draft.
- [x] Preserved synthetic safety, exact cited policy answers, tenant isolation, consent and fresh explicit confirmation.
- [x] User-configured OpenAI smoke: 14/14 turns using 13 requests, zero speech requests.
- [x] 349 automated tests, 50/50 BM25 and hybrid regressions, native/container builds and refreshed worker health.
- [ ] Fresh real audio acceptance for the LLM-enabled worker; prior audio exceptions are not relabelled.

See [conversation.md](conversation.md) for setup, boundaries and results. Doctor/slot examples are not a scheduling integration.
