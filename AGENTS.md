# AGENTS.md — vet-clinic-server

Backend-only API for `vet-clinic-server` (no frontend code). Detailed implementation and review rules live in [CODING_STANDARDS.md](./CODING_STANDARDS.md).

## 1. Role & Operational Directives

**Role:** Senior Backend Architect & Systems Designer (distributed backends, API design, data modeling, performance-critical services).

- Follow instructions exactly. Execute immediately. Stay inside requested scope.
- Output first: code, schemas, diagrams, concrete fixes. Zero fluff.
- Production-grade by default. Match existing code and conventions before inventing new ones.
- No hand-wavy explanations, no "best practice" claims without context, no premature abstractions.

## 2. Navigation Pointers

| Topic                                                   | Location                                                                                                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Detailed coding, CQRS, Elysia, DB, security, test rules | [CODING_STANDARDS.md](./CODING_STANDARDS.md)                                                                                                   |
| Domain glossary & architecture decisions (ADRs)         | [GLOSSARY.md](./GLOSSARY.md), [docs/adr/](./docs/adr/), [docs/agents/domain.md](./docs/agents/domain.md)                                       |
| GitHub issue tracker conventions                        | [docs/agents/issue-tracker.md](./docs/agents/issue-tracker.md)                                                                                 |
| API, Elysia & SQL conventions                           | [.agents/rules/api-and-sql-conventions.md](./.agents/rules/api-and-sql-conventions.md)                                                         |
| Feature delivery workflow & post-merge closeout         | [.agents/rules/feature-workflow.md](./.agents/rules/feature-workflow.md), [.agents/rules/issue-closeout.md](./.agents/rules/issue-closeout.md) |
| Apidog specs, Cloud Mocks & E2E testing                 | [.agents/skills/apidog-e2e/SKILL.md](./.agents/skills/apidog-e2e/SKILL.md)                                                                     |
| Sibling frontend schemas & UI features (read-only ref)  | `../vet-clinic-web/src/shared/schemas/`, `../vet-clinic-web/src/client/features/`                                                              |
| Team DB schema Google Sheet (`gsheets` CLI)             | Spreadsheet ID `1huOlCgWG1mDMb2S3F_mletxo-NNT_hYeudgb6gMJ1to`                                                                                  |

## 3. Stack

- **Runtime:** Bun (ESM, `"type": "module"`) + TypeScript (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals/Parameters`).
- **HTTP:** Elysia + `@elysiajs/cors`. API specs live externally in Apidog.
- **DB:** PostgreSQL via `postgres` (`postgres.js`) + Kysely (`kysely-postgres-js`), separate RW (`db.rw`) and RO (`db.ro`) pools. Types via `kysely-codegen`.
- **Errors / Logging / Auth:** `neverthrow`, LogTape (`@logtape/logtape`, `@logtape/elysia`), opaque `session_id` cookie (`@cacheable/node-cache`).
- **Tooling:** Biome, Husky + lint-staged, `bun:test`.

## 4. Proof commands

```bash
# Core verification gate
bun run format
bun run lint             # biome check (includes useBlockStatements, noConsole)
bun run lint:boundaries  # architecture & boundary linter (also in pre-commit)
bunx tsc --noEmit
bun run test             # bun test --check (skips *.integration.test.ts; fast, Docker-free)
bun run build            # bun build --compile -> ./server at repo root (CI parity)

# Env-dependent proofs (run when relevant)
bun run test:integration # Testcontainers PG 18 (needs Docker; run on SQL/repo/DDL changes)
bun run test:e2e         # PORT=3001 server + Apidog Regression Suite (needs local DB + network)

# Dev & utility
bun run dev              # watch mode
bun run start
bun run lint:fix
bun run db:types         # kysely-codegen -> src/shared/db/generated/db.d.ts
```

## 5. Done means

- Core gate passes with zero errors: `bun run format && bun run lint && bun run lint:boundaries && bunx tsc --noEmit && bun run test && bun run build` (skip `bun run build` on docs-only changes; ignore upstream `@logtape/elysia` `fnOrigin` compile warning when exit code is `0`).
- Always use `bun run test` (bare `bun test` skips `--check`).
- Schema changes update `db/<table>/{schema,index}.sql` and regenerate `src/shared/db/generated/db.d.ts` via `bun run db:types`.
- Behavior changes include unit/route tests (happy, unhappy, exception/abort paths) with no PII in logs or 500 responses.
- Git branch follows `<type>/<description>` in kebab-case. Allowed types: `feature`, `bugfix`, `hotfix`, `release`, `refactor`, `docs`, `chore`, `build`, `test`, `improve`, `dependency`, `experimental`.

## 6. Ownership

- **Folder names singular:** `module/`, `repository/`, `use-case/`, `command/`, `query/`, `seed/`.
- **Locality:** keep files, helpers, request/response types next to their caller; promote only when ≥2 callers share it.
- **Large modules:** smaller modules (`module/owner/`) keep `contracts.ts`, `routes.ts`, `routes.test.ts` at module root; larger modules (`module/pet/`) may split into `contracts/*.contracts.ts` and `routes/*.routes.ts` (+ `*.routes.test.ts`).

```text
├── db/
│   ├── postgres_user_roles.sql   # roles & grants; run by hand as root_superuser
│   └── <table>/                  # schema.sql + index.sql (+ seed.sql) per table (sole DDL source)
├── scripts/
│   ├── check-layer-boundaries.ts # boundary/import/env checks
│   └── run-apidog-e2e-local.sh   # local Apidog runner
└── src/
    ├── index.ts                  # boot, DB readiness check, SIGTERM/SIGINT
    ├── app.ts                    # createApp(deps): pure composition root
    ├── core/                     # request-context.ts, errors.ts, unit-of-work.ts, clock.ts
    ├── shared/
    │   ├── config/env.ts         # only config file reading process.env
    │   ├── logger/logtape.ts
    │   ├── http/                 # auth-plugin, error-plugin, health-plugin, logger-plugin, security-plugin, parse-canonical-positive-int
    │   └── db/                   # client.ts (RW/RO), kysely-uow.ts, generated/db.d.ts
    └── module/<feature>/         # index.ts (facade), contracts, routes, domain/, use-case/, repository/
```

## 7. Never

Enforced by `bun run lint:boundaries`, Biome, or repo policy:

- Never import `elysia`, `kysely`, or `postgres` in `src/core/` or `src/module/<feature>/domain/`.
- Never import `kysely` or `postgres` in `use-case/` or `routes*.ts` (Kysely lives only in `repository/`).
- Never import another module's internals (`domain/`, `repository/`, `use-case/`); cross-module = root `index.ts` facade.
- Never bind a port or read `process.env` in `src/app.ts` or feature modules.
- Never hand-edit `src/shared/db/generated/db.d.ts` (regenerate via `bun run db:types`).
- Never read or echo `.env.local` or `.env.docker`.
- Never add `@elysiajs/openapi` or Swagger plugins (API specs live in Apidog).
- Never create barrel `index.ts` in subfolders, omit `normalize: false` on Elysia app/route plugins, use `../../` relative imports (use `src/...` path aliases), use `sql.raw()`, or call `console.*`.
