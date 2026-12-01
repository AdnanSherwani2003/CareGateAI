# ADR-003: Atomic synthetic dialogue with controlled output

Status: accepted for the local synthetic prototype, 29 November 2026.

The user authorized synthetic-only stop messages while clinical review remains unresolved. Phase 3 therefore uses unreviewed engineering pattern rules and non-clinical stop templates. It exposes no real emergency guidance or patient-facing service.

The Python engine is a deterministic planner. A provider may propose strict administrative intents/fictional fields; it may not choose output text, actions or tenants. The initial provider is a local parser requiring no cloud accounts. Templates are validated before any reply is released.

Store each typed turn, resulting state, optional confirmed request submission, audit and retry receipt in one backend transaction. Separate confirmation and checkpoint writes could leave a committed submission with a stale dialogue prompt after acknowledgement loss. Atomic commits make restart state match the acknowledged action. Existing dialogue calls reject legacy draft/turn/submission endpoints to preserve this invariant.

Use revision and worker-generation checks, stable operation keys, input fingerprints and a saved last reply. Unknown persistence outcomes freeze routine work until rehydration. Resuming claims a new generation; exact latest-turn replay does not call the provider or create another submission.

Consequences: no paid setup; testable offline and with actual MySQL. The parser supports a bounded English input vocabulary. Staff handoff is a consented database flag. Clinical validation, practice retrieval, voice and release evaluation remain separate deliverables.
