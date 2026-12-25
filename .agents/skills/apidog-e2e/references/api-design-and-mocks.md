# Apidog API Design & Cloud Mock Cheatsheet (`vet-clinic-server`)

## 1. CLI Quirks Not Covered in `SKILL.md`

1. **Trailing/leading non-JSON stdout & warnings:** Prefix CLI calls with `NODE_NO_WARNINGS=1` to suppress Node `ExperimentalWarning` noise; `apidog endpoint create` also appends `💡 Post-creation check:` after JSON, so slice stdout from the first `{` to the last `}` before `JSON.parse`.
2. **`responseExamples[].id` validation failure on update:** `apidog endpoint get` returns UUID strings for `responseExamples[].id`, which fails `cli-schema validate endpoint-update` (`should be integer`). Strip non-integer `id` fields from `responseExamples` before validating and calling `endpoint update`.
3. **Required/unsupported flags & scoped listing:** `apidog branch list` requires `--type sprint|general|ai|all`; `apidog schema list` and `apidog mock list` do not accept `--limit`. `apidog endpoint list` filters via `--folder-id` (not `--folder`), and `apidog mock list` does not accept `--endpoint-id` (fetch individual mocks via `apidog mock get <id> --project <id>`). When listing test cases for one endpoint, pass `--endpoint <epId>` (`apidog test-case list --project <id> --endpoint <epId>`) instead of dumping the full catalog.
4. **`test-scenario get --with-case-detail` -> `update` quirks:** `get` returns `httpApiCase.requestBody.type: "application/json"`, which fails `cli-schema validate test-scenario-update` — normalize only `"application/json"` -> `"json"` (do **not** overwrite `syncMode: "SYNC_WITH_TEST_CASE"` on unaffected steps). Keeping `bindType: "API"` (and `bindId`) causes the CLI to re-inject schema fields on save — breaking both union-body endpoints (`oneOf`/`anyOf`, e.g. `INDIVIDUAL` fields into a `JURISTIC` body) and missing-required-key `400` negative tests (re-injecting e.g. `"clinic_name": ""`, turning `400` into `422`). Omit `bindType` and `bindId` (keeping `relatedId`, `syncMode: "MANUAL"`, and full `httpApiCase`) so the manual step persists the exact JSON body.
5. **Environment secrets masking:** `apidog environment get` omits `variables` and `apidog export` masks `secret` values (`db_host`, `db_password`) as `""`. Never run `apidog environment update` from exported data; pass transient overrides via `apidog run --env-var "k=v"` and ask the user to add persistent variables in the Apidog UI.
6. **Scenario cookie jar & `SYNC_WITH_TEST_CASE` ordering:** Apidog shares cookies across steps within a scenario (and appends jar cookies even when a step sets a `Cookie` header). Place unauthenticated "no cookie" cases before login or right after a `Set-Cookie: session_id=; Max-Age=0` step. To reorder `SYNC_WITH_TEST_CASE` steps (`test-scenario update` rejects `bindType: "TEST_CASE"`, and `type: "testCaseRef"` is skipped by `apidog run`), strip down to `MANUAL` steps via `update` and re-import test cases in the desired order via `apidog test-scenario import-steps ... --sync auto`.
7. **`Localhost` port & default `session_id=` cookie param:** `Localhost` targets `http://localhost:3001` (boot local server with `PORT=3001`), and existing endpoint definitions include an enabled empty `session_id=` cookie parameter (auth parsers must treat empty `session_id=` as absent during soft launch).
8. **Avoid `for` loops / env-var wrappers around `apidog` write commands:** Invoking `for ... do NODE_NO_WARNINGS=1 apidog mock create ...` breaks prefix-matching approvals and can stall on permission prompts. Invoke `apidog mock create --project <id> --file <path>` directly (chaining ordered steps with `&&` when mock creation order matters).
9. **Targeted metadata updates & status flips:** For single-field moves or status flips (e.g. `"developing"` -> `"released"`), prefer `apidog endpoint update <id> --project <id> --status released` (or `--folder-id <folderId>`) and `apidog folder move <id> --parent <parentId> --type endpoint` to nest existing `Query`/`Command` folders without deleting or breaking endpoint/mock/scenario references. Fall back to full JSON fetch + stripping non-integer `responseExamples[].id` (item 2) only when editing nested objects/arrays.

## 2. Bottom-Up Schemas & Endpoint Authoring

- Mirror existing folder layouts: `/api/<resource>/{Query,Command}` for single-resource modules, and `/api/<umbrella>/<feature>/{Query,Command}` for umbrella modules with multiple sub-resources (e.g. `/api/clinic-settings/clinic-profile/{Query,Command}`, `/api/clinic-settings/clinic-business-hours/{Query,Command}`); use `<module>/{shared,list,single,register,...}` for schemas.
- Create leaf schemas first and reference them in parent schemas/endpoints via `$ref: "#/definitions/<schemaId>"` with `additionalProperties: false` on object schemas.
- Bind existing project error response components (`400`, `401`, `403`, `404`, `409`, `422`, `500`) in both `responses` (`referencedResponseId`) and `commonResponseStatus`.
- Use realistic Thai clinic data in `responseExamples` (e.g. `สุนัข`, `แมว`, `พันธุ์ผสม/พันธุ์ไทย`, Thai owner/pet names).
- Paginated `GET` list endpoints should include 4 `200` `responseExamples` (mirroring `GET /api/v1/owners`): `Default List`, `Middle Page (has_prev: true, has_next: true)`, `Last Page (has_prev: true, has_next: false)`, and `Empty Search / Filter Result`.

## 3. Frontend Cloud Mock Trigger Conventions

- Always set actual HTTP status codes (`200`, `201`, `204`, `400`, `401`, `404`, `409`, `422`, `500`) and canonical `{ "error_message": "..." }` bodies (`bodyType: "raw"` with `""` for `204`).
- Match each endpoint's exact path parameter name in `location: "path"` conditions (`id` vs `pet_id` vs `species_id`) and use JSONPath (`$.field`) in `location: "body"` conditions.
- Standard frontend trigger conventions:
  - **Path ID errors:** `"0"` → `400`, `"999"` → `404`, `"500"` → `500`, `"409"` → `409`
  - **Query triggers:** `limit=101` → `400`, `search=notfound` → empty `200`, `trigger=trigger-500` → `500`
  - **Header triggers** (for endpoints without path/query IDs): `x-mock-error: 401` / `500`
  - **Body triggers:** duplicate unique field → `409`, blank `"   "` → `422`, future date → `422`, malformed pattern → `400`
- Align static `error_message` wording on `404`/`409`/`422` Cloud Mocks verbatim with the backend error strings (e.g. exact `Duplicate ...`, `Field '...' must be ...`, `... not found for id(s): ...` messages) rather than paraphrased placeholders.
