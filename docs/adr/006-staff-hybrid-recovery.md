# ADR-006: scoped staff operations and local simulated recovery

Status: accepted for the synthetic local demo, 30 November 2026.

The user clarified that the next task is Implementation 6, then approved local MiniLM ONNX and the versioned synthetic consent/YES/STOP/unknown flow. No further external accounts or paid integrations were selected.

Reuse the existing staff sessions, CSRF, memberships, call revisions and append-only audit. Next.js exposes only a bounded same-origin staff proxy. Add read-only scoped policy views; retain developer-managed validated file publication rather than adding an activation endpoint. Store each validated assistant reply with its caller turn so future staff review has exact conversation evidence; historical missing replies stay null.

Use pinned all-MiniLM-L6-v2 ONNX/tokenizer files, local mean pooling/normalization and deterministic RRF. The current corpus is small, so no vector database is needed. Keep topic, complete lexical-support, conflicting-source and evidence/hash controls. Add ranking/model metadata without rewriting policy sources or existing snapshot IDs. Optional ranker failure retains the validated BM25 path. Runtime performs no downloads or remote model-code execution.

Persist voice-consent wording provenance, signed webhook receipts, one recovery entry per call and immutable evaluation counts. Verify raw-body JWT/hash before reading webhook fields. Re-check actual provider presence after reconnect grace; receipt order alone cannot prove a drop. Write intentional hangup before transport deletion. Drop, eligibility and simulated outbox/audit share one transaction. Stop requests clear consent permanently for that call; YES/unknown require staff review and never confirm or submit intake automatically.

Keep externally sent SMS, telephony, automatic resumed calls, public deployment and clinical use deferred. Model regression results are developer evidence, not independent validation. Retention/reset objectives and broader evaluation targets remain explicit release decisions. See the Phase 6 guide for operation and evidence.
