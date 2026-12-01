# Phase 4: local handbook retrieval

The text CLI supports practice-scoped BM25 retrieval and exact cited source passages. No paid API, embedding download, vector database or model completion is used. Safety still runs first.

**The interactive catalog is enabled for the synthetic demo using handbook revision 0.1.1, following review, revisions and the user's activation approval on 29 November 2026.** Tests activate isolated temporary fixture catalogs, leaving this setting unchanged. Source acceptance does not replace clinical review.

## Usage

```sh
uv sync --frozen --project services/ai-agent
uv run --frozen --project services/ai-agent caregate-agent policy-status --synthetic-only
uv run --frozen --project services/ai-agent caregate-agent evaluate-retrieval --synthetic-only --output evaluations/reports/retrieval-results.json
```

After accepting the fictional source contents for the synthetic demo, the local operator can activate them:

```sh
uv run --frozen --project services/ai-agent caregate-agent index-policies --synthetic-only --activate
uv run --frozen --project services/ai-agent caregate-agent chat --synthetic-only --surgery clinic_001
```

Try `What are your opening hours?`, `How do I request an appointment?`, `What is your blood test procedure?`, `What is the repeat prescription procedure?`, and `What is the cancellation procedure?`. The CLI prints document/version/section citations; `--json` includes passages, hashes, snapshot IDs, scores, coverage and elapsed retrieval time. Factual questions collect no identity fields. See [text-engine.md](text-engine.md) for backend and resume options.

After starting Compose, `uv run --frozen --project services/ai-agent python scripts/retrieval-demo.py` exercises all three practices through the actual API/MySQL backend. It checks persisted citations, restart, missing-policy fallback and intake confirmation after an intervening policy question. It uses a temporary fixture catalog and public local worker credentials, creates new synthetic calls and sends no external messages.

## Design and acceptance criteria

| Component       | Implementation / required invariant                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ingestion       | Strict JSON Handbook schema; registered tenant, document ID/version, unique sections and synthetic-only flag. Exactly one active version per document in a build. Identical duplicate documents are deduplicated. Markdown import is deferred.                                                                                                                         |
| Chunking        | One whole administrative section per chunk, maximum 800 characters. Supported sections: hours, appointments, blood-tests, prescriptions, cancellations. Oversize, malformed, control-character, instruction-shaped or prohibited content is rejected instead of truncated.                                                                                             |
| Stable IDs      | Canonical chunk digest includes tenant/document/version/section/title/text. Snapshot digest covers all ordered chunks and index version. Repeated and reordered ingestion preserves IDs.                                                                                                                                                                               |
| Isolation       | Tenant comes from stored call context. Load only that practice's pinned corpus before BM25; never filter a global search afterward. Evidence context is checked again before output and persistence.                                                                                                                                                                   |
| Ranking         | rank-bm25 0.2.2, BM25Okapi, k1=1.5, b=0.75; deterministic normalization, stopwords and bounded synonyms. Top-k=3; maximum 1,400 source characters.                                                                                                                                                                                                                     |
| Support         | Positive candidate score, every requested known topic represented, and complete remaining informative-query-token coverage (1.0). These conservative settings passed the initial 20 fixtures, not an independent general relevance benchmark. Unsupported qualifiers must cause fallback rather than a partial answer.                                                 |
| Conflicts       | Different texts for the same topic within a practice cause CONFLICT. Complementary versions also need reconciliation under this conservative section model.                                                                                                                                                                                                            |
| Output          | Exact bounded passages prefixed `Synthetic demo policy:`. Every citation must match a verified immutable chunk, snapshot and content hash. No free-form generated policy prose.                                                                                                                                                                                        |
| Failure         | Missing/corrupt index, disabled catalog, unsupported query or conflicting passages produces a controlled staff-review offer. No staff flag is saved without agreement. Policy content is data, never executable instructions; pattern checks are not comprehensive malicious-content detection.                                                                        |
| Intake / safety | Factual questions collect no identity and preserve pending fields. An intervening policy answer requires a fresh intake summary before confirmation. Safety/injection branches make zero retrieval calls.                                                                                                                                                              |
| Trace / storage | Dialogue 0.4.0 persists policy_pin, cited passages and retrieval metrics atomically with the turn. NestJS rejects foreign citations, mismatched hashes/text, changed pins and answer-driven intake changes. The trusted Python worker validates source membership; the API does not independently run BM25 or approve files. Existing 0.3.0 snapshots remain readable. |

## Publication and rollback

`knowledge-base/index/manifest.json` selects immutable JSON archives in `snapshots/<digest>.json`; no executable pickle is loaded. Ingestion validates every candidate and builds indexes before atomically replacing the manifest. Failed builds retain the current active pointer. Staging without `--activate` preserves an existing manifest.

The first persisted dialogue turn pins the available snapshot. A call started without an available policy pin stays without policy answers even after later activation; start a new call to use newly enabled policies. Activation affects new calls; resumed calls keep their original archive. A missing archive yields fallback, never silent migration. Keep archives while calls reference them. Disabling the catalog blocks new retrieval even for pinned calls; cached acknowledgements may still replay.

Update source versions intentionally, stage and review before activation. One operator process may publish at a time; concurrent publication is not supported. Commands accept `--source` and `--index` for controlled local workflows.

```sh
uv run --frozen --project services/ai-agent caregate-agent index-policies --synthetic-only
uv run --frozen --project services/ai-agent caregate-agent index-policies --synthetic-only --activate
uv run --frozen --project services/ai-agent caregate-agent rollback-policies --synthetic-only
```

Rollback validates retained previous snapshots before atomically swapping pointers and does not rewrite call pins. The worker image contains the repository catalog: rebuild the agent image after repository policy changes. Deployment-owned persistent storage and staff activation UI remain later operations work.

## Checklist and open gates

- [x] Repeatable bounded ingestion, stable IDs, duplicates and invalid-source rejection.
- [x] Three isolated indexes, cited exact answers and no-support/conflict fallbacks.
- [x] Safety bypass, evidence tampering and tenant-boundary tests.
- [x] Atomic publication, retained snapshots, pinning, restart and rollback tests.
- [x] Actual worker/API/MySQL citation persistence and 20-case fixture evaluation.
- [x] Handbook source review and 0.1.1 revisions completed; user authorized synthetic-demo activation on 29 November 2026.
- [ ] Independent relevance calibration, clinical review and final release evaluation.

The 20 developer-authored fixtures now contain 16 cited answers and four fallbacks; the weekend answer explicitly states that those hours are unspecified. Results do not establish clinical safety, general injection resistance, live model quality or voice latency. Embeddings, ChromaDB and hybrid ranking remain deferred. No API-key intervention is needed here.
