# Implementation 6: staff console, hybrid retrieval and simulated recovery

## Local startup

```powershell
docker compose --profile infrastructure up -d --build --wait
$env:UV_CACHE_DIR = 'D:\caregate-voice-agent\.cache\uv'
uv sync --frozen --extra voice --extra semantic --project services/ai-agent
services/ai-agent/.venv/Scripts/python.exe -B scripts/download-embedding-model.py --download
```

The explicit model setup downloads approximately 90 MB once, checks its SHA-256 and tokenizer Git blob identity, and stores them under ignored `.cache/models/minilm`. Runtime queries use CPU inference locally and never download models or execute remote model code.

Select `CAREGATE_RETRIEVAL_MODE=hybrid` in the worker environment/root `.env` before starting the voice worker. The native text CLI reads process environment; use `$env:CAREGATE_RETRIEVAL_MODE='hybrid'`. `bm25` remains supported. Missing optional dependencies/model files fall back to the independently validated BM25 path; the actual ranker is recorded in the trace.

Start the native voice worker using the [voice guide](voice.md) only for real speech. Neither console setup nor recovery tests require Deepgram calls.

## Staff access

Open <http://127.0.0.1:3000/staff>. Seeded local accounts include:

| Practice | Receptionist                        | Practice admin                  |
| -------- | ----------------------------------- | ------------------------------- |
| Maple    | maple-demo.reception@caregate.test  | maple-demo.admin@caregate.test  |
| Willow   | willow-demo.reception@caregate.test | willow-demo.admin@caregate.test |
| Cedar    | cedar-demo.reception@caregate.test  | cedar-demo.admin@caregate.test  |

The initial local password is `CareGate-local-demo-only!1`, unless the seed password was configured differently. Seeding preserves existing passwords and revoked accounts. These are public local-demo credentials, not deployment credentials.

- Sign-in uses the existing HttpOnly/SameSite session cookie. The CSRF proof stays in tab session storage; a tab without it can read authorized data but must sign in again to mutate. Sign-out clears rendered records and the local proof.
- Every API request independently checks staff identity and practice membership. Browser selections and URL identifiers do not grant authority. The Next.js proxy allows only explicit staff routes, forwards the staff cookie/CSRF proof, and rejects provider/worker routes and foreign write origins.
- Overview counts come from one database transaction. Lists are paginated; call detail contains stored caller/assistant turns, exact citations, validation/retrieval trace and ordered audit pages. Older turns without a stored assistant reply remain distinguishable; replies are not reconstructed or invented.
- Submitted requests may be marked reviewed with current revision/generation checks. Review is an acknowledgement, never a booking or external notification.
- Policies show verified active snapshot hashes, document versions and source sections. Activation/upload remains the validated developer file workflow; no staff activation endpoint is exposed. API reads the index through a read-only directory mount.
- Evaluation rows contain immutable worker-reported regression counts, model/config identifiers and denominators. Structural validation is not independent verification of a reporter's claims, and no clinical validation is implied.

## Reproducible console records

After building the native API (`pnpm --filter @caregate/api build`), run:

```powershell
$env:CAREGATE_RETRIEVAL_MODE='hybrid'
node scripts/seed-console-demo.mjs --synthetic-only
services/ai-agent/.venv/Scripts/python.exe -B scripts/evaluate-hybrid.py --synthetic-only --record-backend
```

The seed invokes business services and the actual Python text engine/API. It creates nine fixed-identity synthetic calls: a submitted request with a cited policy answer, an eligible incomplete/drop case and a synthetic safety stop per practice. Completed seed fixtures are preserved on rerun; incomplete prior runs require inspection. There are no speech requests, real disconnects or external messages in this seed command. The separate evaluation uses the actual local embedding model on the existing 20-case developer corpus, records per-practice totals idempotently, and does not activate a policy catalog.

## Recovery behavior

The caller's optional Yes/No control uses the user-approved versioned wording:

> If this demo disconnects, may we create one simulated follow-up in the staff recovery inbox using your fictional callback ID? Nothing will be sent.

Default is no consent. Consent and wording version are recorded when creating the voice session; ordinary dialogue preserves consent, and a safety lock clears it. A legacy worker checkpoint alone cannot supply the missing voice-consent provenance.

LiveKit sends webhooks to the private API using the local server configuration in `infrastructure/livekit.yaml`. The receiver verifies JWT signature/expiry and the hash of the original request bytes. Durable event receipts reject changed payloads under an existing event ID. Events resolve practice from stored room/session context, never from caller metadata.

After an unexpected leave, wait the configured reconnect grace, then query LiveKit for actual caller presence. Reconnected callers remain active even if leave/join notifications were delayed or reordered. Provider lookup failure defers reconciliation rather than inventing a drop. Intentional hangup is persisted before room deletion, preventing a webhook from generating false recovery.

One transaction records a dropped call, reasoned audit and at most one simulated message per call. Eligibility requires recorded consent/version, a non-escalated dropped call, an incomplete request and a valid fictional `DEMO-` callback ID. Complete, safety-locked, no-consent and unusable-contact cases record a skip reason. Repeated end events cannot create duplicate outbox entries.

In the recovery inbox:

- **Simulate YES:** mark `NEEDS_REVIEW`; record the review request. Do not automatically resume, submit or book anything.
- **Simulate UNKNOWN:** mark/retain `NEEDS_REVIEW`; record an unknown reply.
- **Simulate STOP:** mark `OPTED_OUT`, clear recovery consent, block subsequent YES/unknown replies and further follow-ups.

The neutral message contains no request, symptom or name details. `SIMULATED_SENT` means a local inbox entry exists; it is not proof of external delivery. No SMS provider, phone number, sending tool or paid messaging account is used.

## Hybrid retrieval contract

The approved encoder is [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/tree/1110a243fdf4706b3f48f1d95db1a4f5529b4d41), pinned at revision `1110a243fdf4706b3f48f1d95db1a4f5529b4d41`. ONNX runs through `onnxruntime==1.32.0` and `tokenizers==0.23.3`, with 256-token truncation, attention-mask mean pooling and unit normalization to 384 dimensions. [Upstream guidance](https://github.com/huggingface/sentence-transformers/blob/main/docs/sentence_transformer/usage/efficiency.rst) explains why ONNX output needs pooling/normalization.

Resolve and verify the practice snapshot **before encoding its corpus**. Fuse BM25 and semantic ranks using deterministic reciprocal rank fusion (`k=60`), then retain the existing topic, complete informative-token coverage, conflict, context-size, citation and content-hash checks. Similarity is a ranking signal, not permission to invent policy. Semantic-only paraphrases without full lexical support still fall back; broad language coverage is not claimed.

Content snapshot IDs and their existing 0.4 format stay unchanged. Additive trace fields record `ranking`, exact embedding model/revision, cosine score and RRF score. `top_score` follows the recorded ranker. Database round trips allow only `1e-15` relative serialization tolerance for the three numerical rank scores; coverage, outcome, model identity, citations, hashes and pins remain exact.

## Acceptance and remaining gates

Required checks: authenticated scoped reads/writes; metrics against DB counts; review acknowledgement; persisted replies/evidence; unknown/YES/STOP semantics; forged/replayed webhook rejection; reconnect presence; eligible/ineligible drops; baseline/hybrid negatives; offline actual-model evaluation; browser sign-in/empty/error/logout flows; clean builds and locked dependencies.

Public hosting, production credentials/TLS, retention and reset/restore objectives (D-09), independently reviewed fixture targets (D-06), clinical approval and Phase 5 physical microphone/speaker acceptance remain open. Model ranker tests do not resolve those gates. Policy sources/active snapshots remain the reviewed 0.1.1 demo catalog.
