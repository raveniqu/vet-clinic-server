-- =============================================================================
-- Seed: clinic_profile
-- Description: Idempotent neutral bootstrap row for the singleton clinic profile.
-- Requires: db/clinic_profile/schema.sql
-- Requires: db/clinic_profile/index.sql
-- =============================================================================

INSERT INTO clinic_profile (clinic_name, is_vat_registered, vat_rate)
VALUES ('Vet Clinic', FALSE, 7.00)
ON CONFLICT DO NOTHING;
