---
status: accepted
date: 2026-11-30
---

# Soft-delete owners one-way while preserving immutable PDPA consent history

Deleting an owner (`DELETE /api/v1/owners/{id}`) performs a one-way soft-delete inside a single `db.rw` transaction rather than physically removing rows. The transaction locks the active `owners` row with `SELECT ... WHERE deleted_at IS NULL FOR UPDATE`, soft-deletes active `owner_addresses` (`is_default = FALSE, deleted_at = NOW(), updated_at = NOW()`), then soft-deletes `owners` (`deleted_at = NOW(), updated_at = NOW()`), leaving `owner_consents` untouched.

All live uniqueness indexes on `owners` (`code`, `tax_id_hash`, juristic `tax_id`, `phone_no`, `email`, `line_id`) are partial indexes scoped to `WHERE deleted_at IS NULL`, so soft-deleting an owner immediately frees those identifiers for future re-registration as a new owner record. `DELETE` returns idempotent `204 No Content` even when the owner ID does not exist or is already soft-deleted, making client retries safe and avoiding ID enumeration on sequential `BIGSERIAL` keys.

## Considered options

- **Hard delete with cascade.** Rejected: `owner_consents` carries `ON DELETE RESTRICT` to preserve an immutable PDPA audit trail; hard-deleting owners would destroy legally required consent history.
- **Soft-delete with restore (un-delete).** Rejected: freeing unique identifiers for re-registration conflicts with restoring an older row later. Treating soft-delete as one-way keeps re-registration conflict-free and avoids restore state complexity.
- **Return `404 Not Found` for unknown or already soft-deleted IDs.** Rejected: breaks retry idempotency on `DELETE` and leaks existence of sequential `BIGSERIAL` owner IDs.

## Consequences

- Returning people or organizations must be registered as a new owner record (receiving a new `id` and `owner_code`); soft-deleted rows are never restored.
- All active read queries (`GET /api/v1/owners`, `GET /api/v1/owners/{id}`) and future writes (such as `PUT /api/v1/owners/{id}`) must filter `deleted_at IS NULL` on `owners` and `owner_addresses`.
- `owner_addresses.is_default` must always be cleared alongside `deleted_at` so `uniq_owner_default_address` stays clean.
- When child modules (`pets`, `appointments`, `invoices`) are introduced, `DeleteOwnerService` will add a pre-delete blocking-records check inside the same transaction after acquiring the `FOR UPDATE` lock on `owners` and return `409 Conflict` if active blocking records exist.
