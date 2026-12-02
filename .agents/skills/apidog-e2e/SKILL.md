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
- **Test Suite**: Import each API's Test Scenario into **1 `Regression Suite`** (`7725`) targeting `DEV` (`environmentId: 7013004`). Run locally via `apidog run --test-suite 7725 -e 7013005 -r cli` (or `-e 7013004` for DEV).

## 2. Post-Processors & Contract Testing

- **Do NOT duplicate schema/status assertions** in `postProcessors` scripts (`pm.response.to.have.status(...)`, `Object.keys(body)`, `Number.isInteger(body.id)`) — Apidog Response Validation already checks status and JSON schema against `responseId`.
- **Only assert** business-specific values in `customScript`:
  - `200` / `201`: `Location` header (`/api/v1/.../${body.id}`), security headers (`x-content-type-options`, `x-frame-options`, `referrer-policy`, `content-security-policy`, `cache-control`), and seeded data/masking checks.
  - `422` / `409` / `404` / `400`: exact `pm.expect(pm.response.json().error_message).to.eql("...")` when testing a specific message; no `customScript` needed if contract validation alone suffices.

## 3. Seeding & Cleanup (No `pm.sendRequest`)

- **Never** use `pm.sendRequest` in `preProcessors` to seed data.
- **Plaintext / SQL-seedable data** (e.g. `JURISTIC` owners): use `preProcessors` `type: "database"` (`connectionId: 15875`) with `INSERT INTO ...`, and `postProcessors` `type: "database"` to hard-delete (`DELETE FROM ...`).
- **Backend-encrypted / hashed data** (e.g. `INDIVIDUAL` `tax_id` requiring `AES-256-GCM` + `HMAC-SHA256`): use an explicit HTTP `[Prepare]` step (`POST /api/v1/owners`, `SYNC_MODE: MANUAL`) in the Test Scenario before the test step.
  - Cross-step variables in Test Scenarios **must** use `pm.variables.set(...)` / `pm.variables.get(...)` (local/temporary scenario-scoped variables — never `pm.environment.set(...)`, which piles up persistent environment variables).
  - Always give the user a complete, copy-pasteable recipe (Pre-request `commonScript` + `customScript`, JSON body, Post-response `pm.variables.set`, and FK-ordered SQL cleanup).
- **FK delete order**: `owner_consents.owner_id` uses `ON DELETE RESTRICT`, so always `DELETE FROM owner_consents` before `DELETE FROM owners`.

## 4. Apidog CLI Workflow & Guardrails

- **CLI-first**: Use `apidog` CLI (`--project 1418745`) paired with the `apidog-cli`, `apidog-test-case`, `apidog-test-scenario`, and `apidog-test-automation` skills. Always run `apidog cli-schema get <key>` and `apidog cli-schema validate <key> --file <path>` before `create`/`update` calls.
- **`responseId` lookup**: Query endpoint details via `apidog endpoint get <endpointId> --project 1418745` to look up endpoint-specific `200`/`201`/`204` `responseId`s; bind shared component responses directly (`400`: `3641609`, `404`: `3642321`).
- **Write permissions / AI branch**: If CLI writes to `main` are blocked, ask the user whether to enable External AI Edit Permissions in Apidog Settings or edit on an AI branch (`apidog branch`) and confirm before merging.
- **Spec sync**: Never overwrite Apidog from `docs/openapi/vet-clinic-server.openapi.yaml` via `apidog import`. Update endpoint specs intentionally via `apidog endpoint`, or provide a full copy-pasteable replacement block when handing off doc edits.

## 5. Project ID Reference

- **Project / Module / Scenario Folder (`module_owner`)**: `projectId: 1418745`, `moduleId: 1530095`, `folderId: 1246900`
- **Test Suite (`Regression Suite`)**: `suiteId: 7725`
- **Environments / DB Connection**: `DEV: 7013004`, `Localhost: 7013005`, `connectionId: 15875`
- **Common Script (`generateThaiIDCardNo`)**: `378210`
- **Categories**: `Positive: 2030571`, `Negative: 2030572`, `Boundary: 2030573`
- **Shared Response IDs**: `400 BadRequest: 3641609`, `404 NotFound: 3642321`
