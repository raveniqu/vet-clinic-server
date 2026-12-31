# AGENTS.md — vet-clinic-server

Backend-only API (no frontend code). Detailed rules live in [CODING_STANDARDS.md](./CODING_STANDARDS.md).

## Navigation

| When you need                                     | Read                                                                                                                                           |
|---------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------|
| Coding, CQRS, Elysia, DB, security, testing rules | [CODING_STANDARDS.md](./CODING_STANDARDS.md)                                                                                                   |
| Domain terms & ADRs                               | [GLOSSARY.md](./GLOSSARY.md), [docs/adr/](./docs/adr/), [docs/agents/domain.md](./docs/agents/domain.md)                                       |
| GitHub issue conventions                          | [docs/agents/issue-tracker.md](./docs/agents/issue-tracker.md)                                                                                 |
| API, Elysia & SQL conventions                     | [.agents/rules/api-and-sql-conventions.md](./.agents/rules/api-and-sql-conventions.md)                                                         |
| Feature workflow & closeout                       | [.agents/rules/feature-workflow.md](./.agents/rules/feature-workflow.md), [.agents/rules/issue-closeout.md](./.agents/rules/issue-closeout.md) |
| Apidog specs, mocks & E2E                         | [.agents/skills/apidog-e2e/SKILL.md](./.agents/skills/apidog-e2e/SKILL.md)                                                                     |
| Sibling frontend ref (read-only)                  | `../vet-clinic-web/src/shared/schemas/`, `../vet-clinic-web/src/client/features/`                                                              |
| Team DB schema sheet (`gsheets` CLI)              | `1huOlCgWG1mDMb2S3F_mletxo-NNT_hYeudgb6gMJ1to`                                                                                                 |

## Stack

- **Runtime:** Bun (ESM) + TS (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals/Parameters`).
- **HTTP:** Elysia + `@elysiajs/cors`. API specs live externally in Apidog.
- **DB:** PostgreSQL (`postgres.js` + Kysely), separate RW (`db.rw`) and RO (`db.ro`) pools, types via `kysely-codegen`.
- **Errors / Logs / Auth:** `neverthrow`, LogTape (`@logtape/logtape`, `@logtape/elysia`), opaque `session_id` cookie (`@cacheable/node-cache`).

## Done & Verification

- Core gate (skip `build` on docs-only changes; ignore upstream `@logtape/elysia` `fnOrigin` compile warning when exit is `0`):
  `bun run format && bun run lint && bun run lint:boundaries && bunx tsc --noEmit && bun run test && bun run build`
- Always run `bun run test` (bare `bun test` skips `--check` and picks up `*.integration.test.ts`).
- Env-dependent proofs: `bun run test:integration` (Docker/Testcontainers PG 18; SQL/repo/DDL changes) and `bun run test:e2e` (local DB + network; Apidog suite).
- Schema changes: update `db/<table>/{schema,index}.sql` and run `bun run db:types`.
- Behavior changes: unit/route tests covering happy, unhappy, and exception/abort paths; no PII in logs or `500` responses.
- Branch format: `<type>/<kebab-description>` (`feature`, `bugfix`, `hotfix`, `release`, `refactor`, `docs`, `chore`, `build`, `test`, `improve`, `dependency`, `experimental`).

## Ownership

- **Singular folders:** `module/`, `repository/`, `use-case/`, `command/`, `query/`, `seed/`.
- **Locality:** keep helpers/types beside their caller; promote when ≥2 callers share them. Smaller modules keep `contracts.ts`/`routes.ts` at root; larger ones split into `contracts/*.contracts.ts` and `routes/*.routes.ts`.

```text
db/<table>/{schema,index}.sql   # sole DDL source (+ seed.sql, postgres_user_roles.sql)
scripts/                        # check-layer-boundaries.ts, run-apidog-e2e-local.sh
src/index.ts                    # boot, DB readiness, SIGTERM/SIGINT
src/app.ts                      # createApp(deps): pure composition root
src/core/                       # request-context, errors, unit-of-work, clock
src/shared/{config,logger,http,db}/
src/module/<feature>/           # index.ts (facade), contracts, routes, domain/, use-case/, repository/
```

## Guardrails

Architecture, imports, `normalize: false`, request contract schemas, `process.env`, `sql.raw()`, and style rules are enforced by `bun run lint` and `bun run lint:boundaries`. Non-linted policies:

- Regenerate `src/shared/db/generated/db.d.ts` via `bun run db:types` (never hand-edit).
- Never read or echo `.env.local` or `.env.docker`.
- Never add `@elysiajs/openapi` or Swagger plugins (API specs live in Apidog).
- Never bind a port in `src/app.ts` or feature modules (`src/index.ts` owns server lifecycle).
