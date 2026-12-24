-- =============================================================================
-- Seed: clinic_business_hours
-- Description: Idempotent neutral weekly operating hours for all 7 weekdays
--              (Monday 1 through Sunday 7, 09:00-18:00, open).
-- Requires: db/clinic_business_hours/schema.sql
-- Requires: db/clinic_business_hours/index.sql
-- =============================================================================

INSERT INTO clinic_business_hours (day_of_week, open_time, close_time, is_open)
VALUES
    (1, '09:00:00', '18:00:00', TRUE),
    (2, '09:00:00', '18:00:00', TRUE),
    (3, '09:00:00', '18:00:00', TRUE),
    (4, '09:00:00', '18:00:00', TRUE),
    (5, '09:00:00', '18:00:00', TRUE),
    (6, '09:00:00', '18:00:00', TRUE),
    (7, '09:00:00', '18:00:00', TRUE)
ON CONFLICT (day_of_week) DO NOTHING;
