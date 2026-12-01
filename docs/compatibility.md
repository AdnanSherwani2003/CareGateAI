# Compatibility and verification

Verification date: **29 November 2026**. Native checks ran on Windows; application containers ran on Docker's Linux engine. Framework/package metadata was checked before installation and direct dependencies were pinned. Transitive dependencies are recorded in `pnpm-lock.yaml` and `services/ai-agent/uv.lock`; the agent container also consumes a hash-pinned requirements export.

## Selected core versions

| Component       | Version         | Evidence                                                                    |
| --------------- | --------------- | --------------------------------------------------------------------------- |
| Node.js         | 24.14.0         | Native CLI and container baseline; native and Linux application builds pass |
| pnpm            | 11.25.0         | Frozen workspace install; no unmet peer dependencies                        |
| Python          | 3.13.15         | Native tests and Linux agent container                                      |
| uv              | 0.12.5          | Python dependency resolution and isolated native environment                |
| Next.js / React | 16.4.6 / 19.3.1 | Production build and Chromium smoke checks                                  |
| NestJS          | 12.6.3          | ESM build, actual HTTP tests, container readiness                           |
| TypeScript      | 5.9.3           | Application and contracts type checks                                       |
| Pydantic / Ajv  | 2.14.4 / 8.20.0 | Shared valid/invalid wire fixtures and scenario validation                  |
| ESLint          | 10.16.0         | TypeScript and Next plugin lint checks; zero peer conflicts                 |
| MySQL / Prisma  | 8.4.8 / 7.10.1  | Migrations, restricted grants, real HTTP/SQL tests and Compose bootstrap    |

## Executed checks

| Check                                    | Result                                                                |
| ---------------------------------------- | --------------------------------------------------------------------- |
| Python pytest                            | 148 passed                                                            |
| TypeScript canonical-contract Jest suite | 35 passed                                                             |
| NestJS HTTP Jest suite                   | 4 passed                                                              |
| Real MySQL HTTP/SQL suite                | 29 passed                                                             |
| Playwright Chromium browser suite        | 3 passed                                                              |
| Mock pipeline smoke run                  | 12/12 scripts; explicitly not an AI or safety evaluation              |
| Ruff lint and format / mypy              | Passed                                                                |
| ESLint / Prettier / TypeScript           | Passed                                                                |
| Generated JSON Schema drift check        | Passed                                                                |
| Seeded handbook and evidence references  | Three practices / twelve scenarios validated                          |
| Native production builds                 | Contracts, NestJS and Next.js passed                                  |
| Container builds and startup             | Web, API, agent and MySQL healthy; migration/provision/seed completed |
| Compose infrastructure configuration     | Validated; image manifests checked                                    |

Total: 219 tests passed. Browser checks cover disclosure, API readiness, outage feedback and incompatible metadata. The Phase 2 Python HTTP demo creates confirmed synthetic intake with booked=false. Phase 3's real Python dialogue integration exercises two separately confirmed requests, corrections, worker replacement, duplicate replay, synthetic escalation and consented staff-review flags. Core services remain loopback-bound; native MySQL uses port 3307.

Phase 3 adds contract/OpenAPI 0.3.0 and an additive JSON dialogue-state migration. The 28-case routing corpus tests engineering behavior only. Tests also verify refusal to submit directly after a declined confirmation, output/provider failures, unknown persistence outcomes and refusal to adopt a replacement generation from an old acknowledgement. No clinical efficacy, live LLM or speech quality is inferred from these results. A transient package-download failure during container rebuild succeeded on retry; lockfiles and package versions were unchanged.

MySQL tests cover repeatable seeds, hash storage, tenant/FK isolation, idempotency/concurrent writes, confirmation invalidation, stale generations, escalation locks, sessions/CSRF/logout/expiry, restart rehydration, denied audit edits and rollback after forced audit insert failure. The isolated test container is stopped after testing; its data is preserved. No demo data is truncated.

## Compatibility decisions

- NestJS 12 is ESM. The API uses NodeNext modules and Jest's VM-module mode. The Jest experimental-module warning is expected; the HTTP tests execute rather than being skipped.
- Turbopack's CSS child-process startup failed on this Windows environment. Both development and production use Next.js's supported Webpack mode; native and Linux production builds passed with that setting.
- ESLint 9 is end-of-life, while several legacy React lint plugins still declare peers only through version 9. The foundation uses ESLint 10, typescript-eslint, and the Next.js plugin directly. No peer-version overrides mask a mismatch.
- pnpm 11 settings belong in `pnpm-workspace.yaml`; caches stay within the workspace. Dependency lifecycle scripts are disabled explicitly. Native prebuilt framework dependencies worked in tested environments.
- Docker was reachable outside the execution sandbox. A sandbox-only missing pipe/registry result did not reflect the host engine's actual state.

## Not yet verified

- LiveKit remains optional and has not been started for actual voice tests. MySQL is now a tested default dependency.
- LiveKit Python SDK, Deepgram, Groq and local speech/model adapters remain deferred. No actual voice provider test is claimed. Prisma is implemented on stable 7.10.1.
- Hardware capacity, offline inference speed, provider account quotas, clinical review of safety rules, audio latency and the final independent 50-case suite remain open decisions.
- The GitHub Actions workflow is configured locally; no remote workflow has been executed or repository published.

## Sources checked

- [Next.js installation and requirements](https://nextjs.org/docs/app/getting-started/installation)
- [NestJS migration guidance](https://docs.nestjs.com/migration-guide)
- [LiveKit Python quickstart](https://docs.livekit.io/agents/start/voice-ai/)
- [Pydantic installation](https://pydantic.dev/docs/validation/latest/get-started/install/)
- [pnpm settings](https://pnpm.io/settings)
- [ESLint version support](https://eslint.org/version-support/)
- [Prisma 7 MySQL support](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/mysql)

Registry metadata and actual local checks determine the pinned versions; documentation links alone are not runtime verification.

## Phase 4 verification

The local retrieval implementation passed 148 Python tests, 35 shared-contract tests, 4 API HTTP tests, 29 real MySQL integration tests and 3 browser tests (219 total). The separate 20-case extractive fixture report passed 20/20 with zero observed cross-practice evidence; it is a developer regression set, not an independent AI or clinical evaluation.

Checks cover bounded ingestion, duplicate sources, malformed/injected content, practice-before-search filtering, tampered/foreign evidence, unsupported qualifiers, conflicting passages, atomic publication failure, pinned restart behavior and rollback. An actual Python-to-containerized-NestJS/MySQL run verified persisted citations for all three practices. New writes use dialogue/OpenAPI 0.4.0; no database migration was added.

Native production builds passed after retrying a sandbox-only Windows EPERM trace-copy error outside the sandbox. Linux images built, and the local stack became healthy after recovering an interrupted MySQL startup without deleting data. Ruff, mypy, ESLint, Prettier, types and schema drift checks passed. The worker catalog was verified disabled, matching the user's 29 November 2026 choice pending content review. Isolated fixture tests do not activate it.

Added local dependencies: rank-bm25 0.2.2 and locked NumPy 2.5.5. No embedding model, vector service, paid credentials or remote deployment was introduced. Independent relevance calibration, staff policy administration, hybrid retrieval and voice remain unverified/deferred.

## Synthetic catalog activation - 29 November 2026

After handbook review and revision to 0.1.1, the user authorized activation for the synthetic demo. All three practice snapshots were validated and published with enabled=true; previous archives were retained. The isolated 20-case preflight passed with zero observed tenant leakage, and 76 targeted retrieval/precision/asset tests passed. A live check using the actual enabled catalog persisted six cited answers for each practice (18 total), including identical evidence for opening-hours/opening-times queries, without collecting identity fields or creating intake. Clinical approval and public deployment remain separate unresolved gates.

## Phase 5 verification - 29 November 2026

Executed 273 passing automated tests: 196 Python, 35 shared contracts, 4 API HTTP, 31 isolated real-MySQL integration and 7 browser tests. ESLint, Prettier, TypeScript, Ruff, mypy, generated schemas and OpenAPI drift checks passed. API/web Linux production images built and the local API, web, MySQL and base agent became healthy. The optional self-hosted LiveKit server and native speech worker were started.

Deepgram authentication accepted the locally stored key without displaying it. The explicit free-credit confirmation flag was present; account credit balance/billing remains the user's responsibility. An actual LiveKit/Deepgram audio-file check produced two partial events, one final transcript, a cited policy answer, one durable MySQL turn and 605 non-silent return audio frames. First synthesized-frame timing was persisted (approximately 360 ms of TTS and 1,866 ms from SDK end of speech to worker audio readiness in that one run). These are individual connectivity observations, not benchmark percentiles or human-audible latency.

A separate headless Chromium check used generated fictional speech through the actual browser UI, Next.js proxy, LiveKit, Deepgram and backend. It verified connected state, a visible citation, a playing audio element, mute/unmute, hangup and zero page errors. This found and fixed the Docker public-origin mismatch and an early-ready-packet race. No real microphone or human listening was involved. Ignored evidence: `evaluations/reports/live-voice-smoke.json`, `live-browser-voice.json` and `live-browser-voice.png`.

Handbooks remain at 0.1.1 and the approved policy catalog remains enabled. No handbook, fixture, index snapshot or retrieval-engine changes were needed. Human microphone/speaker acceptance, full manual voice scenarios, clinical review, public deployment and performance targets remain open as documented in voice.md and D-06.

## Phase 6 verification - 30 November 2026

Executed 314 passing automated tests: 226 Python, 35 shared contracts, 4 API HTTP, 39 isolated real-MySQL integration and 10 Playwright browser tests. The full JavaScript check command, Ruff/format/mypy, schema/OpenAPI drift checks and Linux production builds passed. Docker Desktop was started from its installed per-user location after the initial database run could not reach a stopped engine. A negative emergency fixture initially failed because it attempted to retain recovery consent; it was corrected to preserve the existing safety rule. No safeguard was relaxed.

The approved public MiniLM files were downloaded once and checked against their immutable revision and model/tokenizer identities. Actual local ONNX inference returned normalized 384-dimensional vectors and passed all 20 existing retrieval cases. Three per-practice evaluation records were imported idempotently. Nine repeatable console calls were created through business services and the real text engine/API, including submitted intake, cited hybrid answers, incomplete consented drops and synthetic safety stops. No speech calls or external messages were used.

The actual containerized staff UI passed sign-in, membership-limited selection, request review, full stored conversation/citation display, policy versions, local evaluation records, UNKNOWN/YES/STOP handling and logout with zero page errors. A live check found and fixed stale list rendering when changing tabs; the regression is covered. Screenshots were inspected for overview and recovery layout.

A separate real LiveKit participant joined and disconnected without a microphone or agent dispatch. Its signed webhook passed raw-body verification, provider/grace reconciliation produced exactly one dropped call and simulated outbox entry, and repeated finalization did not duplicate it. Unit/integration negatives cover forged/tampered/replayed events, reconnect presence, eligibility, tenant scope, CSRF and irreversible opt-out.

Evidence is ignored under `evaluations/reports`: `staff-console.json`, `recovery-webhook.json`, `hybrid-results.json`, `staff-overview.png`, `staff-call-detail.png` and `staff-recovery.png`. API/web/agent/MySQL/LiveKit were started locally; the native voice worker was refreshed with hybrid configuration. Catalog activation, source revision 0.1.1 and all existing snapshot hashes remain unchanged. These checks do not close physical voice acceptance, clinical approval, D-06 release targets, D-09 retention/restore objectives or public hosting decisions.

## Phase 7 verification - 30 November 2026

Executed 323 passing automated tests: 235 Python, 35 shared contracts, 4 API HTTP, 39 isolated real-MySQL integration and 10 browser tests. Lint, formatting, mypy/types, generated schema/OpenAPI drift, native production builds and rebuilt local container readiness passed. The final MySQL coverage run uses actual Babel instrumentation with a placeholder-report guard. Python safety line/branch coverage is 100%/100%, dialogue 92.1%/90.8%; API recovery 100%/90%. Coverage targets remain unapproved rather than silently imposed.

The new 50-case developer-labelled release set passed 50/50 with BM25 and 50/50 using the actual cached pinned MiniLM model. Reports include category denominators, failures and fixture/source/model identity. These are synthetic regression results, not independent clinical or population metrics.

The user approved 12 actual audio cases with a 300-second input limit and confirmed physical microphone/speaker operation. All 12 reservations totalled 43.44 seconds of PCM (one interrupted case accounted conservatively at its reservation). Ten cases passed. Willow client playback evidence was lost when the initial collector pagination error was corrected; its durable cited answer/timing were recovered without replay. Injection speech split into two finals, both handoff offers, with missing end-to-frame timing and a failed single-turn expectation. Worker audio readiness p50/p95 was 1.83s/2.76s across 12 available turn samples; human-audible latency remains unmeasured. Both exceptions remain open; no additional charged retries ran.

A manual backup of the pre-audio demo restored into a distinct tmpfs MySQL project, with schema/row comparison and 10 policy-file checksum checks. Identical manual reset statements were tested only on that disposable restored database. Existing demo data was not reset, no automatic deletion was added, and all source handbooks/manifest/snapshots remain byte-identical and enabled. Exact transitive audit fixes leave pnpm and pinned Python runtime audits with no known vulnerabilities; source/browser scans found no configured provider-secret or private-key matches.

The source-only 0.7.0-rc.1 portfolio archive includes an entry checksum manifest and excludes actual secrets, builds, dependencies/model binaries, audio, reports and database backups. CI definitions were extended but no remote CI, Git tag, public hosting or clinical approval is claimed. See [release readiness](release-readiness.md), [ADR-007](adr/007-synthetic-release-evaluation.md) and [hazards](hazards.md).

## Conversational upgrade verification - 30 November 2026

The reported greeting/audio-check fallback was caused by regex-only intent parsing and an absent conversational model. The optional OpenAI-compatible structured planner now supplies scoped acts/fields to the existing authoritative dialogue engine. Dialogue 0.8 adds at most eight messages of persisted context without a database migration; old versions remain readable. Speech remains composed from controlled wording, with exact cited policy passages and independent backend confirmation checks. Fictional doctor/slot examples are read-only; patient selection fills a draft.

Executed 349 passing automated tests (258 Python including 23 new conversational regressions, 35 shared contracts, 4 API HTTP, 42 real MySQL and 10 browser). The actual Python/API/MySQL boundary check passed against both isolated integration services and the rebuilt local containers. Both 50-case BM25 and actual cached hybrid evaluations still passed. Lint/formatting/types/mypy, schema/OpenAPI drift, production/container builds and source/browser secret checks passed. The 10 protected knowledge JSON files are byte-identical and the catalog remains enabled.

The user configured OpenAI and approved a bounded hosted text run. Actual gpt-6-luna output passed all 14 synthetic turns using 13 requests, with at most 700 completion tokens per request and zero speech requests. Persistent reservations and per-run reports retain the budget evidence. The native voice worker was refreshed with LLM configuration and returned health HTTP 200. No new actual-provider audio case was run or human-audible latency claimed. See [conversation.md](conversation.md) and [ADR-008](adr/008-conversational-planner.md).
