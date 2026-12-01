# ADR-001: Foundation boundaries and contract authority

- Status: accepted for Phase 1
- Date: 2026-11-28
- Context: the agreed blueprint separates Python AI orchestration from NestJS durable business operations. Paid providers and clinical rules remain unresolved.

## Decision

Use a pnpm monorepo for Next.js/NestJS/contracts and an isolated uv project for Python. Start in mock mode only. Generate JSON Schema from strict Pydantic models and consume it through non-coercing Ajv validators; shared valid/invalid fixtures are compatibility evidence.

Expose foundation health and capability metadata only. Do not substitute in-memory business writes for the future authoritative MySQL API. Checkpoints, authorization, intake and audit come in Phase 2.

Use local, synthetic assets. Emergency-shaped examples use a literal scripted marker, not unreviewed medical rules or emergency instructions. Report mock checks separately from AI and clinical evaluation.

## Consequences

No provider account is required. A mock success cannot be interpreted as implemented speech, persistence, safety classification, RAG or booking. Changes to Pydantic wire fields require regenerated schemas and passing checks in both runtimes. Async streaming contracts and final intake fields remain future decisions.
