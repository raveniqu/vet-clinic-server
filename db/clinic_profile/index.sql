-- =============================================================================
-- Indexes: clinic_profile
-- Description: Enforces single-clinic singleton cardinality (at most 1 row).
-- Requires: db/clinic_profile/schema.sql
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS uniq_clinic_profile_singleton
    ON clinic_profile ((TRUE));
