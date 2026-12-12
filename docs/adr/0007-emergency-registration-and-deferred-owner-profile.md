---
status: accepted
date: 2026-12-11
---

# Atomic emergency registration with deferred individual owner profile

`POST /api/v1/emergency-registrations` registers an `INDIVIDUAL` owner and one pet atomically inside a single `db.rw` transaction from five required flat JSON fields (`prefix`, `first_name`, `phone_no`, `pet_name`, `pet_species_id`), returning `201 Created` with `{ owner_id, pet_id }` (no `Location` header). Active `phone_no` collisions (`uniq_owners_phone_no_live`) return `409 Conflict` and roll back the entire transaction; unknown `pet_species_id` returns `422 Unprocessable Entity`. Additional pets are registered afterward via `POST /api/v1/pets`.

Extending ADR-0002, `owners.tax_id` becomes nullable for `INDIVIDUAL` owners only: `chk_owners_individual_fields` enforces that `tax_id` and `tax_id_hash` are either both `NULL` or both `NOT NULL`, while `chk_owners_juristic_fields` enforces `tax_id IS NOT NULL` for `JURISTIC` owners. No completeness or emergency-flag column is added to `owners`; incomplete profiles are inferred from missing nullable fields (`tax_id IS NULL`) with no completeness filter on `GET /api/v1/owners`.

Emergency registration sets `owners.acquisition_channel = 'WALK_IN'` and inserts zero `owner_addresses` and zero `owner_consents` rows so read endpoints surface `addresses.residential = null` (`address = null` in list) and `consents = { privacy_policy: false, appointment: false }` without fabricating consent events. Completing an emergency owner's profile goes through the existing strict full-profile `PUT /api/v1/owners/{id}` (requiring `last_name`, `tax_id`, `date_of_birth`, `gender`, `addresses.residential`, and `consents.privacy_policy: true`), which appends initial audit rows for both `PRIVACY_POLICY` and `APPOINTMENT` when no prior `owner_consents` rows exist.

Emergency pets require no `pets` DDL changes: `sex = 'UNKNOWN'`, `reproductive_status = 'UNKNOWN'`, `temperament = 'DOCILE'`, `status = 'ACTIVE'`, `is_estimated_date_of_birth = FALSE`, all optional fields `NULL`, and zero `pet_weights` rows.

## Considered options

- **Explicit completeness column (`is_profile_complete` / `profile_status`) on `owners` and list filter.** Rejected: adds schema state and backfill complexity when missing fields (`tax_id IS NULL`) already indicate an incomplete individual profile.
- **Add `UNKNOWN` to `PetTemperament` enum or make `pets.temperament` nullable.** Rejected: defaulting emergency pets to `DOCILE` avoids modifying `pets` DDL, `PetTemperament`, and existing pet read/write contracts.
- **Allow partial updates on `PUT /api/v1/owners/{id}` or add `PATCH /api/v1/owners/{id}`.** Rejected: keeping `PUT /api/v1/owners/{id}` strictly full-profile ensures profile completion enforces full data/PDPA invariants and prevents clearing required fields on complete owners.
- **Split into two calls (emergency owner + `POST /api/v1/pets`) or match/reuse existing active owner on `phone_no` collision.** Rejected: two calls risk orphaned incomplete owners if pet creation fails, and auto-reusing an existing owner on `phone_no` match risks attaching a pet to the wrong owner on a phone typo.
- **Insert explicit `false`/`false` `owner_consents` rows at emergency check-in.** Rejected: zero rows distinguishes uncaptured consent from an explicit PDPA opt-out while keeping read responses `{ privacy_policy: false, appointment: false }`.

## Consequences

- Manual DEV DDL update on `owners` in DBeaver as `dev_user_rw` (per ADR-0001) is required before running `bun run db:types` during implementation. Tightening `uniq_owners_tax_id_hash_live` with `AND tax_id_hash IS NOT NULL` is partial-index B-tree hygiene (PostgreSQL unique indexes already treat `NULL`s as distinct by default); applying the updated predicate on an existing database requires `DROP INDEX uniq_owners_tax_id_hash_live;` before re-creating it, since `CREATE UNIQUE INDEX IF NOT EXISTS` otherwise keeps the old index predicate.
- `GET /api/v1/owners` and `GET /api/v1/owners/{id}` must skip `tax_id` decryption/masking when `tax_id` is `NULL` on `INDIVIDUAL` owners, returning `tax_id: null`; `JURISTIC` owners keep non-null `tax_id`.
- `PUT /api/v1/owners/{id}` must handle `taxId: null` / `taxIdHash: null` snapshots and record both initial `PRIVACY_POLICY` and `APPOINTMENT` consent rows when completing an owner with zero prior `owner_consents` rows.
- Apidog (`Vet-Clinic`) requires updating `OwnerIndividualResponse` (nullable `tax_id` and nullable `addresses.residential`) and `OwnerListItem` (nullable `tax_id`), plus adding the new `POST /api/v1/emergency-registrations` endpoint spec, schemas, Cloud Mocks, and regression scenarios alongside emergency read/complete cases in existing owner/pet scenarios.
