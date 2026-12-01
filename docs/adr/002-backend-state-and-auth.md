# ADR-002: Durable state and local authentication

- Accepted for Phase 2, 2026-11-28. Local synthetic demo only.
- User-confirmed intake: fictional name and callback ID for appointment, blood-test, prescription and cancellation requests; no identity intake for opening-hours questions. DOB is not collected; preferred day is optional. Names use `Demo ` and contacts use `DEMO-…` identifiers.
- Prisma/client/MariaDB adapter are pinned to stable 7.10.1. MySQL is 8.4.8. The Prisma CLI `latest` tag pointed to an 8.0 release candidate when checked.
- NestJS/MySQL owns confirmed state, revisions, worker generation, consent and escalation locks. Python writes through authenticated HTTP. Backend contract version is 0.2.0; mock turn contracts remain 0.1.0.
- Staff authenticate with scrypt-hashed passwords and random opaque, HttpOnly, SameSite=Strict cookies. Session and CSRF tokens are hash-stored; sessions expire in eight hours. Mutations require CSRF and reject an unapproved Origin.
- Workers use practice-scoped, hash-stored opaque tokens checked for active status and expiry on every request. Seed credentials expire after 30 days; revocation/rotation is an operator responsibility. The local demo uses public fixture credentials, never real accounts.
- Receptionists/admins read and review assigned practice requests. Worker mutations and staff actions are separated. Policy administration comes later. Login attempts are bounded per email/IP in this single API process.
- Every business write requires a UUID Idempotency-Key. A receipt, business changes and audit commit in one transaction. Same-key retries return the original result; changed payload/actor/operation conflicts. Deadlock/unique-conflict retries are bounded.
- Call mutations lock a tenant-scoped row and verify revision/generation. Backend generation denotes the worker incarnation, independently of future per-turn speech IDs. Checkpoints upsert drafts and preserve omitted drafts. Corrections invalidate confirmation; submitted intake is immutable.
- Escalation ends routine work and prevents subsequent intake, claims or recovery consent. This stores a trusted worker decision; it does not classify clinical risk.
- Audit sequence is allocated under the call lock. The runtime role cannot update/delete audit or transcript rows. Migration/provisioning has a separate identity; the API refuses a root/migration runtime account. DB administrators remain privileged; no absolute immutability is claimed.
- Database connections are limited to loopback or Compose's mysql hostname. The MySQL 8 handshake permits key retrieval for this private synthetic profile. Remote/TLS databases, distributed limiting and public exposure require a separate deployment decision.
- Reseeding preserves passwords, membership changes, revocations and expiry. It never reactivates a revoked worker.
