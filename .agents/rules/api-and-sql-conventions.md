---
trigger: model_decision
description: Apply when designing API contracts (Apidog or Elysia), writing Kysely SQL queries, authoring DDL, or implementing routes and repositories in vet-clinic-server.
---

# API, Elysia & SQL Conventions

1. **No response-field SQL aliases:** Select raw table column names in Kysely/SQL (e.g., `code`, never `code AS species_code` or `code AS breed_code`). Map DB column names to wire response field names in the route/DTO mapper layer.
2. **Response shapes:**
   - Single-resource `GET` endpoints (e.g., `GET /api/v1/auth/me`, `GET /api/v1/owners/{id}`, `GET /api/v1/pets/{id}`, `GET /api/v1/clinic-settings/profile`) return a flat JSON object directly (including `id` so clients never hardcode IDs for follow-up updates) — do not nest under a redundant wrapper key like `{ user: { ... } }` or `{ data: { ... } }`.
   - Paginated tables return `{ page, limit, total_items, total_pages, has_next, has_prev, data: [...] }`.
   - Unpaginated lookup or sub-resource lists return a resource-named object wrapper (e.g., `{ species: [...] }`, `{ breeds: [...] }`, `{ weights: [...] }`) rather than bare arrays or `{ data: [...] }`.
3. **Blank-string coercion on nullable string inputs (new endpoints):**
   - Coerce empty or whitespace-only strings (`trim === ""`) to `null` on nullable string request fields.
   - For patterned nullable strings (e.g., `date_of_birth`, `microchip_number`, `measured_at`), allow `^\s*$` alongside the valid pattern and `null` in wire schemas so domain normalization runs cleanly.
   - Keep non-string nullable fields strictly typed (`400` on `""`) and blank required strings rejected with `422`. Do not retroactively change released endpoints unless requested.
4. **ISO 8601 calendar dates for `DATE` columns:** Use `YYYY-MM-DD` (`format: "date"`) for `DATE` fields such as `date_of_birth` — never full `date-time` — to prevent timezone off-by-one-day shifts.
5. **`PUT` vs `PATCH` and Elysia path parameter consistency:**
   - Use `PUT` for full editable-profile replacement (preserving immutable or separately managed fields such as generated codes, lifecycle `status`, initial histories, and append-only logs; skip DB writes on total no-op). On new `PUT` endpoints, require all editable keys explicitly (use `t.Nullable(...)` rather than `t.Optional(t.Nullable(...))` so clients echo `null` from `GET` and missing keys fail with `400`).
   - Use `PATCH /api/v1/<resource>/{id}` for targeted lifecycle/partial updates (idempotent `204` no-op preserving `updated_at`).
   - Use a single uniform dynamic parameter name per path segment across all Elysia routes so the radix router never conflicts.
6. **Elysia plugin & contract rules:** `normalize: false` on sub-routers, `additionalProperties: false` on request `t.Object` schemas, and `t.Number({ ..., multipleOf: 1 })` instead of `t.Integer(...)` in request schemas are enforced by `bun run lint:boundaries`.
   - For shared global context/guard plugins (`newAuthPlugin`), keep a stable `{ name: "auth-context" }` without a `seed` so child `.use(newAuthPlugin())` calls deduplicate against `createApp` instead of overwriting `ctx.actor`.
   - Global `onBeforeHandle` allowlists must normalize `HEAD` -> `GET` and strip a single trailing `/` (when `pathname.length > 1`) so route matching stays consistent across soft-launch and enforced modes.
7. **Uniform `499` / `500` route handling & PII-free error logging:** Every route file in a module must share the same `handleAbortOrUnexpected` contract: `RequestAbortedError` → `499` `{ "error_message": "Client disconnected" }` logged at `warn`; unexpected errors → `500` `{ "error_message": "Internal Server Error" }` logged at `error` with `errorCode` and `reason` only — never log raw `cause` objects (PostgreSQL error `detail` can carry PII/offending values).
8. **Explicit `23505` constraint allowlist:** Never map every PostgreSQL `23505` violation to `409 Conflict`. Map only explicitly allowlisted constraint/index names (`Record<string, string>`) to `409`; unknown constraints (including app-generated code collisions like `pets_code_key`) must surface `500 UnexpectedError`.
9. **DDL defaults, FK & index hygiene:** Keep semantic business defaults (e.g., `vat_rate = 7.00`) in the domain/application layer rather than SQL `DEFAULT` clauses (reserve SQL `DEFAULT` for structural columns such as boolean `FALSE` flags and `NOW()` timestamps). Default foreign keys to `ON DELETE RESTRICT` (avoid `ON DELETE SET NULL` that silently erases history), and only add non-unique indexes actually used by implemented queries (no speculative dead-weight indexes). Because `db/<table>/index.sql` uses `CREATE [UNIQUE] INDEX IF NOT EXISTS`, changing an existing index's columns or `WHERE` predicate requires an explicit `DROP INDEX <name>;` before re-creating it on existing DBs (record this in manual DEV SQL notes and verify `pg_indexes.indexdef`).
   - For `TIME` columns exposed as `HH:mm`, enforce `close_time < TIME '24:00:00'` and `EXTRACT(SECOND FROM <col>) = 0` in the `CHECK` constraint (matching a row-mapper regex like `/^((?:[01]\d|2[0-3]):[0-5]\d)(?::00(?:\.0+)?)?$/`) so direct SQL edits cannot trigger `500` or silently truncate seconds.
   - **Deadlock-free multi-row locking:** Whenever a transaction locks more than one row in the same table (`FOR UPDATE`), acquire all locks in strictly ascending `id` order (`ORDER BY id ASC FOR UPDATE`, e.g., combining parent + siblings in one sorted query) across every write path touching that table.
