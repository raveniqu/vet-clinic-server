---
status: accepted
date: 2026-12-25
---

# Derive scheduled service prices from timestamps and serialize active overlap checks with row locks

`service_prices` stores only workflow-intent statuses (`DRAFT`, `ACTIVE`, `ENDED`, `CANCELLED`) over half-open intervals `[effective_from, effective_to)` (`effective_to IS NULL` means open-ended, `CHECK (effective_to IS NULL OR effective_to > effective_from)`). Whether an `ACTIVE` price is currently in effect, scheduled for the future (`effective_from > NOW()`), or past its `effective_to` is derived at read time against `NOW()` rather than stored as a `SCHEDULED` status. `PUT /api/v1/clinic-settings/service-prices/{id}` is permitted only while `status = 'DRAFT'` (`409 Conflict` otherwise); once published, price amounts and dates are never overwritten. Status transitions via `PATCH /api/v1/clinic-settings/service-prices/{id}` allow `DRAFT -> ACTIVE | CANCELLED`, started `ACTIVE` (`effective_from <= NOW()`) `-> ENDED` (closing `effective_to = NOW()` only when open-ended or `effective_to > NOW()`, preserving an already-past `effective_to`) or `-> CANCELLED` (leaving `effective_to` unchanged), and future-scheduled `ACTIVE` (`effective_from > NOW()`) `-> CANCELLED` only (`422` on `ENDED`, since setting `effective_to = NOW()` would violate `effective_to > effective_from`); `ENDED` and `CANCELLED` are terminal.

Non-overlapping `ACTIVE` intervals per `service_catalog_id` are serialized inside the `db.rw` unit-of-work transaction by locking the parent `service_catalogs` row (`SELECT id FROM service_catalogs WHERE id = $1 FOR UPDATE`) before validating overlaps and writing. When creating or activating an `ACTIVE` price with `auto_close_active_overlap = true` (default), any overlapping `ACTIVE` price whose `effective_from` is strictly earlier than the new price's `effective_from` is automatically trimmed to `effective_to = new.effective_from` and transitioned to `ENDED` if `new.effective_from <= NOW()` (or left `ACTIVE` as a scheduled handover if `new.effective_from > NOW()`). Any overlap where `existing.effective_from >= new.effective_from` — or any overlap when `auto_close_active_overlap = false` — rolls back the transaction with `409 Conflict`.

## Considered options

- **Add a stored `SCHEDULED` status in `service_prices`.** Rejected: time advances without API calls, so a stored `SCHEDULED` row stays stale at `effective_from` unless a background cron job reliably promotes rows at midnight across timezones and outages. Downstream billing and overlap checks would still need timestamp comparisons and `IN ('ACTIVE', 'SCHEDULED')` predicates anyway.
- **Enforce non-overlapping `ACTIVE` intervals with PostgreSQL `EXCLUDE USING gist` (`btree_gist`).** Rejected for v1: per ADR-0001 and `db/postgres_user_roles.sql`, `dev_user_rw` is `NOSUPERUSER` and cannot run `CREATE EXTENSION btree_gist`, adding a manual `root_superuser` dependency on DEV and test setups. Locking the parent `service_catalogs` row with `FOR UPDATE` serializes all concurrent API writes cleanly without extra extensions; `btree_gist` can still be added later as defense-in-depth if direct SQL writes become a risk.
- **Reject all overlapping `ACTIVE` prices without auto-close, or make `DRAFT` prices immutable.** Rejected: forcing staff to manually end an existing price before adding a replacement creates two-step friction and risks brief unpriced gaps; allowing `PUT` only on `DRAFT` rows lets staff fix typos before publishing while keeping all published (`ACTIVE` / `ENDED` / `CANCELLED`) billing history strictly immutable.

## Consequences

- Callers resolving the current effective price (including Domain 02 Appointments and Domain 05 Billing) must filter `status = 'ACTIVE' AND effective_from <= NOW() AND (effective_to IS NULL OR effective_to > NOW())` rather than relying on `status = 'ACTIVE'` alone.
- Direct manual `INSERT` or `UPDATE` statements on `service_prices` in DBeaver bypass application-level `FOR UPDATE` locking and must respect non-overlapping `ACTIVE` ranges manually unless `btree_gist` is added later.
- `vet-clinic-web` aligns its mock contracts (`EXPIRED` -> `ENDED`, `INACTIVE` -> `SUSPENDED` on catalogs, `status` -> `is_active` + `is_custom` and nullable `categoryCode` on categories, `defaultDurationMinutes` -> `service_duration_minutes` `1..480`) when wiring the real API repository.
