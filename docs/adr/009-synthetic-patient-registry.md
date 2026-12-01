# ADR-009: persistent synthetic patients in the existing intake transaction

Accepted for the local fictional demo on 1 December 2026. The user requested richer voice workflows and selected **20 seed patients per practice**.

Extend the existing Prisma/MySQL database and NestJS write authority. Python may call a tenant-scoped identity lookup and carry its verifiable receipt; the LLM only proposes bounded intent and field changes. Do not introduce a parallel database, model-authored medical history or a second confirmation mechanism.

Use four synthetic tables for patient identities, appointment records, immutable prescription history and repeat requests. Keep existing intake as the parent administrative request. Compound tenant/patient/request and prescription FKs prevent mismatched relationships. Preserve existing requests with nullable patient links; never fabricate a migration backfill.

New profiles require separate generation consent and final request confirmation. The final transaction inserts the profile, links the intake, creates the typed service record and saves audit/dialogue state together. Existing idempotency, optimistic revision and worker generation protections remain authoritative. Identity matching is a demo check, not clinical authentication.

Appointments and blood tests store requested preferences only. Repeats await simulated review and cannot approve or change a medicine. Cancellations record a request without altering historical appointment status. The staff registry is read-only; the runtime account cannot write prescription history. All records are clearly fictional, and no communication is sent.

Keep legacy offline contracts compatible. Enable registry dialogue `0.9.0` for the configured conversational backend/voice path. Retain exact handbook grounding and original safety/consent gates. Validate production voice coordination against the real isolated database with controlled speech/model providers; disclose fresh real-provider acceptance as pending rather than inferring it from these tests.

See [the implementation and verification guide](../patient-registry.md).
