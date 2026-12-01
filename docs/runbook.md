# Local prototype runbook

## Native startup

Follow root README commands. API listens on `127.0.0.1:3001`; Next.js development listens on `127.0.0.1:3000`. Optional agent health:

```sh
uv run --frozen --project services/ai-agent caregate-agent serve
```

With DATABASE_URL configured, API readiness executes a real MySQL check and reports scope=backend/database=connected. Without it, native readiness explicitly reports scope=foundation/database=not-configured. Neither evaluates voice or clinical safety. Agent health validates mock assets only. The text engine remains in mock mode; the separately enabled Phase 5 speech worker is documented in [voice.md](voice.md).

## Troubleshooting

| Symptom                                      | Action                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Python resolves to the Microsoft Store alias | Install/select Python 3.13 with uv, then rerun `uv sync --project services/ai-agent --python 3.13.15`. |
| Restricted uv cache location                 | Set `UV_CACHE_DIR` to an accessible workspace cache path.                                              |
| Package dependencies out of date             | Run `pnpm install --frozen-lockfile`; do not bypass the lockfile on routine runs.                      |
| API unavailable in web UI                    | Start `pnpm dev:api`; check `/health/live` and server-only `API_INTERNAL_URL`.                         |
| Docker engine pipe missing                   | Start Docker Desktop with Linux containers, then run `docker info`.                                    |
| Schema drift                                 | Intentionally update Pydantic models, export schemas, then run both-language checks.                   |
| Unexpected provider traffic                  | Stop the process and inspect configuration. Phase 1 imports no cloud SDKs.                             |

## Persistence and reset

Application state is now in the mysql-data named volume. Compose runs the separate bootstrap migration/provision/seed service before the runtime API. `docker compose --profile infrastructure down` preserves the volume. Volume deletion is deliberately excluded from startup/test commands. See backend-api.md for credentials, native connection configuration and isolated tests.

Generated smoke reports live under ignored `evaluations/reports/`. Fixture regeneration changes versioned source examples; review the diff rather than treating it as a database reset.

API restart/rehydration and transactional rollback are tested. The user selected manual backup/reset and verified restoration in an isolated database, with no automatic retention deletion. These commands and their executed restore/reset evidence are in [release readiness](release-readiness.md). The existing demo database has not been reset. Backup custody, RPO/RTO and named ownership remain unspecified. Keep migration/admin credentials out of the API environment. Root/operator provisioning is local-only and the API requires the restricted caregate_app account.

## Release evidence

Record the commit, runtime versions, commands and results. Preserve failed runs in CI. The mock smoke report always declares `ai_quality_evaluated=false` and `clinical_safety_evaluated=false`. Live audio latency and safety evaluation need separate datasets and actual providers.
