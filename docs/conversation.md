# Conversational receptionist upgrade

## Root cause

The speech worker used Deepgram for transcription, then constructed `DialogueEngine` without a provider. That selected `RuleIntentProvider` in `intent.py`, a small regex parser. `Am I audible?` and `Hey, hi there` produced no administrative intent or recognized policy topic, so `_apply()` selected `unknown_handoff`. There was no conversational language model in that path. `OutputGuard` also deliberately restricted speech to approved templates; replacing transcription alone could not fix this behavior.

## Implementation

An explicitly enabled `ChatCompletionsProvider` now supplies **context-aware structured proposals** to the same engine. It identifies greetings, audio checks, small talk, gratitude, goodbyes, administrative intents, corrections, policy follow-ups and requests for fictional examples. It receives the selected fictional practice, pending intents/fields, bounded conversation history and previously offered demo examples. Context survives API/database reload in optional dialogue 0.8 snapshots. Old 0.3/0.4 records and the offline rule parser remain supported. No SQL migration is required.

The model chooses a conversational act and validated fields; it cannot supply spoken policy text, tenant/call/request IDs, executed actions, citations, consent or success messages. Natural prompts and conversational acknowledgements are composed from controlled wording. This is an LLM-powered receptionist with bounded speech, rather than an unrestricted chatbot.

`demo_directory.py` provides read-only fictional patient, doctor, slot and ID examples, reproducible within one practice/call. Selecting a fictional patient fills draft name/callback fields only. Doctor/slot examples are explicitly illustrative: they do not represent real clinicians, availability, held slots or bookings. The existing intake records a preferred weekday; it does not add a scheduling system or doctor/time reservation fields.

## Protections

- Existing synthetic safety checks run **before** the LLM. Known emergency, uncertainty, advice and injection matches still bypass it. All clinical speech remains restricted to existing non-clinical stop/handoff wording.
- Model output is bounded JSON with strict Pydantic validation. Additional fields, model-written responses, inconsistent acts and invented identity values are rejected without changing intake. Generated identity fields enter through the scoped demo tool only.
- A model's `AFFIRM` classification cannot submit or consent. The Python engine and NestJS retain their independent exact explicit-confirmation checks against the previous full read-back. Corrections cause a fresh read-back; submitted requests stay immutable.
- An active intent can be corrected before submission without creating a second unwanted request. Requests intentionally added remain queued separately.
- Policy answers still use the existing catalogue, practice filtering, support threshold, snapshot/hash validation and exact cited passages. For a policy follow-up, code may prepend the topic but retains every word of the original question. The model cannot remove unsupported qualifiers or lower the support threshold. Some semantic paraphrases therefore still require clarification when the handbook cannot support them.
- History contains at most eight user/assistant messages and is scoped to the call and practice. Backend checks reject foreign scope, oversized context, missing 0.8 context and legacy-version context injection. Only current-practice state is sent to the configured model.
- HTTP requests have a bounded timeout and 700 output-token limit, no automatic retries, no arbitrary tools and no redirects carrying the key. Refusals, incomplete output, invalid JSON and service errors have a controlled retry/clarification response; no success is invented.
- Keys stay in the native worker environment. Browser consent now discloses possible transcript processing by the configured language-model provider. The source/browser secret scan also checks `CAREGATE_LLM_API_KEY`.

The original clinical rules remain engineering-only and are not comprehensive clinical triage. Synthetic demo use only; no real communications or external booking integration is introduced.

## OpenAI setup

Create a project key on the [OpenAI API keys page](https://platform.openai.com/api-keys), check the project's available API credit and spending controls, and add these values to the ignored root `.env`. Never put the actual key in documentation, browser variables or chat.

```dotenv
CAREGATE_LLM_ENABLED=true
CAREGATE_LLM_BASE_URL=https://api.openai.com/v1
CAREGATE_LLM_MODEL=gpt-6-luna
CAREGATE_LLM_API_KEY=YOUR_PROJECT_API_KEY
CAREGATE_LLM_RESPONSE_FORMAT=json_schema
CAREGATE_LLM_REASONING_EFFORT=none
CAREGATE_LLM_TIMEOUT_SECONDS=10
```

GPT-6 Luna supports Chat Completions, structured outputs and `none` reasoning effort; this setting avoids allocating reasoning tokens for the small planning task. Availability and allowance must be checked in the user's project. See the [model reference](https://developers.openai.com/api/docs/models/gpt-6-luna), [structured output guide](https://developers.openai.com/api/docs/guides/structured-outputs) and [API quickstart](https://developers.openai.com/api/docs/quickstart). The optional OpenAI Developers plugin can also help with API onboarding.

After updating the API/web containers, restart the native worker so it reads the new settings:

```powershell
docker compose --profile infrastructure up -d --build --wait
services/ai-agent/.venv/Scripts/python.exe -B -m caregate_agent.voice_worker start
```

End existing voice sessions before restarting their worker. An enabled but incomplete LLM configuration fails startup; `CAREGATE_LLM_ENABLED=false` explicitly selects the old no-LLM rule mode. Core tests and ordinary text commands remain offline. To explicitly use the configured model in text mode:

```powershell
services/ai-agent/.venv/Scripts/python.exe -B -m caregate_agent.cli chat --synthetic-only --llm
```

For another compatible provider, configure its `/v1` base URL/model/key and supported reasoning setting. `json_object` can be explicitly selected if JSON Schema output is unsupported; local schema validation and all business guards still apply. No automatic provider or format downgrade occurs.

## Verification

`test_conversation.py` exercises social turns, paraphrased administrative proposals, history/restart, intent/name/day corrections, fictional examples and selection, explicit confirmation, safety bypass, scope poisoning, malformed output, local HTTP transport and the voice coordinator. Controlled proposals test integration and invariants; they do not measure hosted-model understanding.

The real MySQL suite adds 0.8 persistence/tenant/bounds negatives, a semantic-agreement submission rejection, and `conversation-boundary-check.py`, which runs the actual Python engine through NestJS/MySQL with controlled proposals across seven turns and reloads. It verifies a selected fictional patient remains a draft until explicit yes, then checks a cited policy answer and duplicate-turn replay. It makes zero hosted inference or speech requests.

The separate opted-in hosted text smoke checks fourteen synthetic turns with a hard bound of fourteen LLM requests and 700 completion tokens per request. It uses memory only, produces a local report, and makes **zero speech requests**:

```powershell
services/ai-agent/.venv/Scripts/python.exe -B scripts/live-conversation-smoke.py --synthetic-only --live-llm
```

Local reports go to ignored `evaluations/reports/`. A failed hosted turn stays failed. The previous audio allowance is not reused; new Deepgram audio acceptance requires a new approved run. Actual hosted-model and speaker behavior must not be inferred from the controlled regression tests.

## Executed results — 30 November 2026

- **349 automated tests passed:** 258 Python, 35 shared-contract, 4 API HTTP, 42 real MySQL integration and 10 Playwright browser tests. The new Python coverage includes 23 conversational regressions.
- Both existing 50-case BM25 and cached actual-MiniLM release evaluations still passed 50/50. Handbook sources, activation manifest and retained snapshots are byte-identical to the pre-change backup (10 JSON files); the catalog stays enabled.
- The user configured OpenAI and approved at most 14 hosted synthetic text requests / 700 completion tokens each. The actual `gpt-6-luna` check passed **14/14 turns using 13 requests**, including both reported phrases, small talk, a paraphrased appointment request, fictional patient generation/selection, weekday correction, thanks, tentative agreement without submission, explicit yes, cited hours, fictional doctors/slots and goodbye. Zero speech requests, real communications or provider retries occurred. The check used memory only; it created no backend records.
- Request reservations persist in `hosted-conversation-budget.json`; a process lock prevents concurrent runs, and per-run reports are retained. Do not delete the ledger to bypass approval. No further hosted check was needed after the passing run.
- The real API/MySQL boundary check also passed against the rebuilt local containers. Lint, formatting, TypeScript, mypy, schema/OpenAPI drift, production build, restricted source/browser secret checks and container readiness passed.
- The native voice worker was refreshed with the user's configured LLM and its health endpoint returned HTTP 200. This validates activation/startup, not a new speaker-audible end-to-end check or a latency guarantee. The previous bounded audio run and its two exceptions remain historical evidence; no new audio run was authorized here.

Refresh the browser and start a new synthetic voice session to use the updated worker and consent disclosure.
