---
status: accepted
date: 2026-12-04
---

# Soft-delete pets one-way while hard-deleting pet weights and deriving weight summaries

Deleting a pet (`DELETE /api/v1/pets/{id}`) performs a one-way soft-delete inside a single `db.rw` transaction: it locks the active `pets` row (`SELECT ... WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`), physically removes all `pet_weights` rows for that pet (`DELETE FROM pet_weights WHERE pet_id = $1`), and then soft-deletes `pets` (`deleted_at = NOW(), updated_at = NOW()`). The partial unique index `uq_pets_microchip_number` (`WHERE microchip_number IS NOT NULL AND deleted_at IS NULL`) immediately frees any microchip number for re-registration, and `DELETE /api/v1/pets/{id}` returns idempotent `204 No Content` even when the pet ID is unknown or already soft-deleted (matching ADR-0003). `DELETE /api/v1/owners/{id}` also enforces ADR-0003's pre-delete blocking-records check for active `pets` (`deleted_at IS NULL`) under the `FOR UPDATE` lock on `owners`, returning `409 Conflict` if any active pets remain.

Registration and latest weights are not stored as separate columns on `pets`. `POST /api/v1/pets` accepts an optional, nullable `registration_weight_kg` (`> 0`, `<= 9999.999`, max 3 decimal places); when provided, it atomically inserts the initial `pet_weights` row with `measured_at = created_at`. Read models derive `registration_weight_kg` from the first recorded `pet_weights` row (`ORDER BY id ASC`, keeping it invariant to backdated `measured_at` entries) and `latest_weight_kg` from the most recent measurement (`ORDER BY measured_at DESC, id DESC`); both are `null` when a pet has no `pet_weights` rows yet. `PUT /api/v1/pets/{id}` never modifies weights; new measurements are append-only via `POST /api/v1/pets/{id}/weights`.

## Considered options

- **Soft-delete `pet_weights` or leave them untouched on pet delete.** Rejected: `pet_weights` has no `deleted_at` column and is not a legally mandated PDPA audit trail (unlike `owner_consents` in ADR-0003). Hard-deleting `pet_weights` inside the delete transaction keeps `pet_weights` free of orphaned rows for deleted pets while preserving `pets.deleted_at` and `pets.code` history.
- **Require `registration_weight_kg` on `POST /api/v1/pets` or store it as a column on `pets`.** Rejected: clinic staff may register a pet before weighing it, and storing a separate column on `pets` duplicates `pet_weights` data. Deriving `registration_weight_kg` from `pet_weights` (`ORDER BY id ASC`) keeps a single source of truth.
- **Derive `registration_weight_kg` by `ORDER BY measured_at ASC`.** Rejected: a backdated entry via `POST /api/v1/pets/{id}/weights` would retroactively overwrite `registration_weight_kg`.

## Consequences

- Active pet queries and updates must always filter `pets.deleted_at IS NULL`, and `DELETE /api/v1/owners/{id}` must check `pets` (`deleted_at IS NULL`) before soft-deleting an owner.
- `registration_weight_kg` and `latest_weight_kg` in `GET /api/v1/pets` and `GET /api/v1/pets/{id}` are nullable (`number | null`).
- If a pet is registered without `registration_weight_kg` and a weight is later added via `POST /api/v1/pets/{id}/weights`, that first recorded measurement becomes both `registration_weight_kg` and `latest_weight_kg`.
