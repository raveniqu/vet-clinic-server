---
name: apidog-e2e
description: >-
  Conventions and workflow for designing Apidog endpoint specs, shared schemas,
  Cloud Mocks, and E2E regression tests in vet-clinic-server. Use when creating
  or updating Apidog endpoints, schemas, mocks, test cases, scenarios, or suites.
---

# Apidog E2E Testing Conventions (`vet-clinic-server`)

## 1. Structure: 1 Scenario per API -> 1 `Regression Suite`

- **Endpoint Test Cases vs Scenario-only `MANUAL` steps**:
  - **Stateless / single-request endpoints** (e.g. `GET /health`, standalone smoke/validation checks): create focused cases under the API endpoint (`TC-01`, `TC-02`, ...) via `apidog test-case` (validating JSON payloads with `apidog cli-schema validate`), bound to the matching `responseId` so Apidog **Response Validation (Contract testing)** runs automatically, then import into the scenario with `SYNC_WITH_TEST_CASE`.
  - **Stateful / auth-chained endpoints** (need `[Prepare]` login, `[Setup]`, `[Verify]`, and `[Teardown]`/restore + FK-safe DB cleanup, e.g. `clinic-settings`): author `TC-*` cases directly as `MANUAL` steps inside the Test Scenario and skip duplicating them in the endpoint `Test Cases` tab.
- **Test Scenarios (strict 1:1 with API endpoints)**: Create **1 test scenario per 1 API endpoint** (e.g. `GET List owners`, `GET Get list pets`, `POST Register a new pet`) inside the feature's scenario folder (`module_<feature>`, e.g. `module_pet`). Never bundle multiple endpoints into one scenario; add new cases for existing endpoints (e.g. `TC-08` on `DELETE /api/v1/owners/{id}`) to that endpoint's existing scenario. Organize cases into groups (`Happy Case`, `Boundary Case`, `Validation Case`, `Conflict Case`) with `SYNC_WITH_TEST_CASE` bindings where applicable.
- **Test Suite**: Import each API's Test Scenario into **1 `Regression Suite`** (`<suiteId>`) targeting `DEV` (`<devEnvId>`). Run locally via `apidog run --test-suite <suiteId> -e <localEnvId> -r cli` (or `-e <devEnvId>` for DEV).

## 2. Post-Processors & Contract Testing

- **Audit existing `postProcessors` on schema relaxation**: Whenever a feature makes a response field nullable or introduces a new variant on an existing table/endpoint, audit existing list/get test-case `postProcessors` that iterate over shared DB rows (e.g., guard nullable fields with `item.tax_id !== null` before regex matching) so older cases do not break when new rows exist in DEV DB.
- **Pre-processor `commonScript` & Dynamic Values**: Attach project `commonScript` helpers (e.g., `generateThaiIDCardNo()` for `tax_id`) and use legacy Postman-style Apidog Dynamic Values (`pm.variables.replaceIn("{{$randomPhoneNumber}}")`, `{{$timestamp}}`, `{{$randomInt}}`) across **all** test-case `preProcessors` (both SQL-seeded and HTTP-seeded) — never hand-roll `Date.now()`, `Math.random()`, hardcoded `tax_id` prefixes, or Faker dot-syntax (`{{$phone.number}}`). For constrained phone tests (prefix vs middle-digit), derive from `{{$randomPhoneNumber}}`.
- **SQL seeding hygiene**: Match response schema code patterns (e.g., `OWN-YYYYMM-{2_letters}NNNN`, `PET-YYYYMM-{2_letters}NNNN`) so Apidog Response Validation passes, and cast `NULL::timestamptz` when `UNION ALL`ing with `NOW()` in PostgreSQL.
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
- **Shared-DEV resilience (never assume empty parent rows):** When a scenario tests complete-set operations (e.g., bulk sibling reorder) against shared master data, never assume `roots[0]` has zero children on **DEV**; dynamically select a parent with zero existing children (or include existing IDs) in `[Setup]`, and restrict any manual DEV cleanup strictly to `E2E_*`-prefixed test rows so manual DEV data is never deleted.
- **FK delete order**:
  - Owners: `owner_consents.owner_id` uses `ON DELETE RESTRICT`, so always `DELETE FROM owner_consents` before `DELETE FROM owners`.
  - Pets: delete `pet_weights` -> `pets` -> `pet_breeds` -> `pet_species`, and always delete `pets` before `owners`.
  - Clinic Services: delete `service_prices` -> `service_catalogs` -> custom `service_categories` (`WHERE is_custom = TRUE`).

## 4. Apidog CLI Workflow & Guardrails

- **Dynamic ID discovery (no hardcoded IDs)**: Resolve project, module, folder, test suite, environment (`Localhost` / `DEV`), DB connection, common script, category, and shared response IDs via `apidog` CLI using the `apidog-cli`, `apidog-test-case`, `apidog-test-scenario`, and `apidog-test-automation` skills. If multiple matching choices exist, ask the user before proceeding.
- **Parallel authoring & local-first verification**: Author/update endpoint specs, shared schemas, test cases, and scenarios in parallel with backend tickets instead of waiting for DEV deployment. Run the `Regression Suite` against `Localhost` first (`apidog run --test-suite <suiteId> -e <localEnvId> -r cli`), then re-run against `DEV` (`-e <devEnvId>`) after backend merge/deploy (and any manual DEV SQL).
- **CLI-first**: Use `apidog` CLI (`--project <projectId>`) paired with the `apidog-cli`, `apidog-test-case`, `apidog-test-scenario`, and `apidog-test-automation` skills. Always run `apidog cli-schema get <key>` and `apidog cli-schema validate <key> --file <path>` before `create`/`update` calls.
- **`responseId` lookup**: Query endpoint details via `apidog endpoint get <endpointId> --project <projectId>` to look up endpoint-specific `200`/`201`/`204` `responseId`s and resolve shared component response IDs (e.g. `400`, `404`) via `apidog` CLI.
- **Write permissions / AI branch**: If CLI writes to `main` are blocked, ask the user whether to enable External AI Edit Permissions in Apidog Settings or edit on an AI branch (`apidog branch`) and confirm before merging.
- **Spec sync**: Never overwrite Apidog from `docs/openapi/vet-clinic-server.openapi.yaml` via `apidog import`. Update endpoint specs intentionally via `apidog endpoint`, or provide a full copy-pasteable replacement block when handing off doc edits.
- **Endpoint description diagrams**: When authoring or updating Apidog endpoint descriptions, place `## 📐Flow Diagram` (`bash` vertical spine + boxed `uow.run(db.rw)`) and `## 🔁Sequence Diagram` (`mermaid` with `autonumber`, `break`, and `rect rgb(235, 245, 255)` for transactions) below `## ✍️Pseudocode`.
- **Apidog CLI `2.2.12` guardrails**:
  - Always fetch fresh snapshots from `main` before editing resources so earlier merges are not clobbered.
  - `test-scenario create` saves metadata only (`steps: []`): immediately follow with `apidog test-scenario import-steps <scenarioId> --source test-case --endpoint <epId> --ids <ids> --sync auto`.
  - Always set explicit `path` on test cases (never `path: null`), or path params (`{id}`, `{species_id}`) fail to substitute.
  - `test-case-create` requires `apiDetailId`, `commonParameters`, and capitalized `requestBody.generateMode: "Normal"` (whereas `test-case get` reads back `"normal"`).
  - `apidog test-suite run` fails with permission error on AI branches: verify individual scenarios via `apidog test-scenario run <id> --branch <aiBranch>`, and run `apidog test-suite run <suiteId>` on `main`. After `apidog test-case update` on an AI branch, `test-scenario run` may execute a stale imported snapshot — verify updated cases directly via `apidog test-case run <caseId> --branch <aiBranch>` before merging.
  - Never pass `"variables": []` in `apidog environment update` — it wipes existing environment variables (e.g. `{{db_host}}`).
  - For `$ref` response schemas (`#/definitions/<schemaId>`, including nested `items.$ref`), pick (`--data-schema-ids`) and update via `apidog schema update`, keeping `properties`, `required`, and `x-apidog-orders` aligned.
  - For Mock Expectations: match `mock-update`/`mock-create` schema (`apiDetailId`, `conditions`, `ipCondition`, `response.bodyData` JSON string); order mocks **most specific -> least specific -> fallback last**; `apidog mock get --branch` ignores `--branch` (reads `main`), so verify mock edits in Apidog UI before merging. Because `ordering` is not writable via CLI, reordering requires recreating mocks in priority order and deleting old IDs; after `apidog branch merge --endpoint-ids` -> `main`, inspect `apidog mock list` on `main` and remove old duplicate IDs only after spot-checking the new payloads (`allowAutomationWriteMainBranch: true` via `apidog project settings get` is required for direct CLI merges/writes to `main`).
  - **API specs & Cloud Mock conventions:** For bottom-up schema/endpoint authoring, CLI stdout/UUID/`--limit` quirks, and frontend mock trigger conventions, read [API Design & Cloud Mock Cheatsheet](./references/api-design-and-mocks.md).
