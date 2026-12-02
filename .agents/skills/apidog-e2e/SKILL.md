---
name: apidog-e2e
description: >-
  Conventions and workflow for creating Apidog E2E regression tests in vet-clinic-server.
  Use when creating or updating Apidog test cases, test scenarios, or regression suites.
---

# Apidog E2E Testing Conventions (`vet-clinic-server`)

## 1. Structure: 1 Scenario per API -> 1 `Regression Suite`

- **Endpoint Test Cases**: Create focused cases under the API endpoint (`TC-01`, `TC-02`, ...) via `apidog test-case` (validating JSON payloads with `apidog cli-schema validate`), bound to the matching `responseId` so Apidog **Response Validation (Contract testing)** runs automatically.
- **Test Scenarios**: Create/manage scenarios with `apidog test-scenario` (e.g. `GET List owners`), organizing cases into groups (`Happy Case`, `Boundary Case`, `Validation Case`, `Conflict Case`) with `SYNC_WITH_TEST_CASE` bindings where applicable.
- **Test Suite**: Import each API's Test Scenario into **1 `Regression Suite`** (`<suiteId>`) targeting `DEV` (`<devEnvId>`). Run locally via `apidog run --test-suite <suiteId> -e <localEnvId> -r cli` (or `-e <devEnvId>` for DEV).

## 2. Post-Processors & Contract Testing

- **Do NOT duplicate schema/status assertions** in `postProcessors` scripts (`pm.response.to.have.status(...)`, `Object.keys(body)`, `Number.isInteger(body.id)`) — Apidog Response Validation already checks status and JSON schema against `responseId`.
- **Only assert** business-specific values in `customScript`:
  - `200` / `201`: `Location` header (`/api/v1/.../${body.id}`), security headers (`x-content-type-options`, `x-frame-options`, `referrer-policy`, `content-security-policy`, `cache-control`), and seeded data/masking checks.
  - `422` / `409` / `404` / `400`: exact `pm.expect(pm.response.json().error_message).to.eql("...")` when testing a specific message; no `customScript` needed if contract validation alone suffices.

## 3. Seeding & Cleanup (No `pm.sendRequest`)

- **Never** use `pm.sendRequest` in `preProcessors` to seed data.
- **Plaintext / SQL-seedable data** (e.g. `JURISTIC` owners): use `preProcessors` `type: "database"` (`connectionId: <connectionId>`) with `INSERT INTO ...`, and `postProcessors` `type: "database"` to hard-delete (`DELETE FROM ...`).
- **Backend-encrypted / hashed data** (e.g. `INDIVIDUAL` `tax_id` requiring `AES-256-GCM` + `HMAC-SHA256`): use an explicit HTTP `[Prepare]` step (`POST /api/v1/owners`, `SYNC_MODE: MANUAL`) in the Test Scenario before the test step.
  - Cross-step variables in Test Scenarios **must** use `pm.variables.set(...)` / `pm.variables.get(...)` (local/temporary scenario-scoped variables — never `pm.environment.set(...)`, which piles up persistent environment variables).
  - Always give the user a complete, copy-pasteable recipe (Pre-request `commonScript` + `customScript`, JSON body, Post-response `pm.variables.set`, and FK-ordered SQL cleanup).
- **FK delete order**: `owner_consents.owner_id` uses `ON DELETE RESTRICT`, so always `DELETE FROM owner_consents` before `DELETE FROM owners`.

## 4. Apidog CLI Workflow & Guardrails

- **Dynamic ID discovery (no hardcoded IDs)**: Resolve project, module, folder, test suite, environment (`Localhost` / `DEV`), DB connection, common script, category, and shared response IDs via `apidog` CLI using the `apidog-cli`, `apidog-test-case`, `apidog-test-scenario`, and `apidog-test-automation` skills. If multiple matching choices exist, ask the user before proceeding.
- **Parallel authoring & local-first verification**: Author/update endpoint specs, shared schemas, test cases, and scenarios in parallel with backend tickets instead of waiting for DEV deployment. Run the `Regression Suite` against `Localhost` first (`apidog run --test-suite <suiteId> -e <localEnvId> -r cli`), then re-run against `DEV` (`-e <devEnvId>`) after backend merge/deploy (and any manual DEV SQL).
- **CLI-first**: Use `apidog` CLI (`--project <projectId>`) paired with the `apidog-cli`, `apidog-test-case`, `apidog-test-scenario`, and `apidog-test-automation` skills. Always run `apidog cli-schema get <key>` and `apidog cli-schema validate <key> --file <path>` before `create`/`update` calls.
- **`responseId` lookup**: Query endpoint details via `apidog endpoint get <endpointId> --project <projectId>` to look up endpoint-specific `200`/`201`/`204` `responseId`s and resolve shared component response IDs (e.g. `400`, `404`) via `apidog` CLI.
- **Write permissions / AI branch**: If CLI writes to `main` are blocked, ask the user whether to enable External AI Edit Permissions in Apidog Settings or edit on an AI branch (`apidog branch`) and confirm before merging.
- **Spec sync**: Never overwrite Apidog from `docs/openapi/vet-clinic-server.openapi.yaml` via `apidog import`. Update endpoint specs intentionally via `apidog endpoint`, or provide a full copy-pasteable replacement block when handing off doc edits.
