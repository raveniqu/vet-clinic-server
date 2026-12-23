---
trigger: model_decision
description: Apply when starting or advancing a feature/API ticket through wayfinder, grilling, spec creation, ticket breakdown, implementation, review, PR, or Apidog E2E steps.
---

# Feature Delivery Workflow

Default pipeline for API/feature tickets in this repo:

`wayfinder` / `grill-with-docs` → `to-spec` → `to-tickets` → `implement` / `implement-spec` → `code-review` / `scrutinize` → `pr` → Apidog E2E test cases (`apidog-e2e`, using `apidog-cli`).

## Stage Guardrails

1. **Fresh session for implementation:** Stop after `/to-tickets` and prompt the user to start a fresh session for `implement` / `implement-spec`.
2. **Skills during implementation:** Read and apply `ponytail`, plus `elysiajs` whenever a feature or API endpoint is involved.
3. **Do not jump stages:** Only write glossary/ADR docs during `wayfinder` / `grill-with-docs`, Spec issue during `to-spec`, and tracer-bullet tickets during `to-tickets` (plus `db/<table>/` DDL updates per rule 5 when schema changes are needed before manual DEV SQL).
4. **Parallel Apidog work & local-first E2E:** Author and update Apidog resources (endpoint specs, shared schemas, test cases, scenarios) in parallel with backend implementation instead of waiting for DEV deployment. Resolve Apidog project/suite/environment IDs via `apidog` CLI (asking the user if multiple choices exist), verify against `Localhost` first (`bun run test:e2e -- --test-scenario <scenarioId>` for targeted runs), then re-run against `DEV` after merge/deploy (and any manual DEV SQL) and flip endpoint `status` from `"developing"` to `"released"`.
5. **DDL update, Google Sheet sync & manual DEV SQL before `/implement-spec`:** Whenever a feature adds or modifies `db/<table>/` DDL, update `db/<table>/schema.sql` + `index.sql` (and `seed.sql` if applicable) right after `/to-tickets`, present a concise column/constraint/index delta summary, and provide the exact manual DEV SQL to apply in dependency order in DBeaver as `dev_user_rw` (per ADR-0001) before starting the fresh implementation session — `bun run db:types` runs `kysely-codegen` against `DATABASE_RW_URL` (`.env.local` → DEV DB). When the issue links the team schema Google Sheet and the `gsheets` plugin is connected, offer or directly update the `<table_name>` tab via `gsheets` CLI matching the sheet layout (`F1` = `schema.sql`, `F2` = `index.sql`, Row 3 blank, `A4:F*` = Data Dictionary `Column | Data Type | Constraints | Default | Description | Example Data`, 3 blank rows, then `Example_records`; prefix leading-zero strings like `tax_id`/`phone_no`/`postal_code` with `'` in `USER_ENTERED` writes, bold + `#E8F0FE` header rows, auto-size columns). Include a handoff note for the fresh session to carry any uncommitted docs/DDL/`db.d.ts` onto `feature/<slug>`.
6. **Branching & execution strategy:** Never implement on `main`; create a feature branch (`feature/<slug>`). Choose sequential vs parallel(`/implement-spec`) execution per task: run small or tightly coupled work sequentially on the branch; for larger multi-slice features, land shared foundation first (e.g. `db:types`, Testcontainers DDL, module shell) and parallelize disjoint vertical slices in isolated worktrees/workspaces merging back into the feature branch. If an isolated worktree lacks `node_modules` and offline install fails, symlink `node_modules` from the main workspace (gitignored). Apidog-only tickets (touching no repository files) can run in parallel on the frontier without git worktrees or merge steps.
7. **Do not inspect UI preview links unprompted (local sibling source OK):** When a tracker issue references a frontend preview URL, skip browser inspection unless the user explicitly asks. When it references local sibling `vet-clinic-web` source paths (e.g., `vet-clinic-web/src/...`), inspect those schema/form files directly during `wayfinder` / `grill-with-docs` to surface wire and validation mismatches before `/to-spec`.
8. **Refresh E2E evidence & Spec on post-review deltas:** When an additive contract change lands on an open PR (e.g., new response field or changed default `limit`), sync Apidog schema/mocks, record the delta on the Spec issue, and re-run Localhost Apidog E2E against HEAD so PR evidence never goes stale.
9. **Review depth & mixed backend/Apidog `/implement-spec` runs:** On multi-ticket `/implement-spec` features, run Apidog-only tickets (`#71`/`#73`-style) without git worktrees/merges alongside backend worktrees, and run both `code-review` and `scrutinize` before marking the PR ready to merge.
10. **PR diagrams:** Include both a terminal-friendly ASCII flow/tree diagram and a Mermaid diagram in PR descriptions for reviewer clarity across terminal and GitHub UI.
11. **Env var & deploy runbook sync:** Whenever adding or changing required boot env vars in `src/shared/config/env.ts` (including `NODE_ENV=production`-only vars, since `Dockerfile` runs with `NODE_ENV=production`), update both `.env.example` and `.github/workflows/README.md` (Dokploy env block + Environment completeness checklist) before merge.

## GitHub Issue Hierarchy & Links

- **Team tracking ticket** (e.g. `#18`) is the parent of the **Spec** issue (`Spec: <METHOD> <path> — ...`, label `ready-for-agent`, assignee `@me`).
- **Implementation** and **Apidog E2E** tickets are sub-issues of the **Spec** issue (`ready-for-agent`, assignee `@me`), referencing the team tracking ticket in `## Parent`.
- Link sub-issues & blocking edges inline via `gh` 2.94+ (`gh issue create --parent <parent> --blocked-by <n>,<n> ...`, or `gh issue edit <parent> --add-sub-issue <child>` / `gh issue edit <child> --add-blocked-by <blocker>`). Fall back to REST `sub_issues` / `dependencies/blocked_by` only on older `gh`. Omit redundant `## Blocked by` text sections in GitHub tickets when native blocking links are set.
- **PR issue links:** Use explicit `Closes GitHub issue #<num>` / `Relates to GitHub issue #<num>` lines in PR bodies; because GitHub does not auto-close non-adjacent wording, close issues post-merge via [issue-closeout.md](./issue-closeout.md).
