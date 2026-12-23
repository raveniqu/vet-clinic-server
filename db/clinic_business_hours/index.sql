-- =============================================================================
-- Indexes: clinic_business_hours
-- Description: Enforces one row per ISO-8601 weekday (at most 7 rows total).
-- Requires: db/clinic_business_hours/schema.sql
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS uniq_clinic_business_hours_day_of_week
    ON clinic_business_hours (day_of_week);
