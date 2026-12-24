-- =============================================================================
-- Table: clinic_business_hours
-- Description: Stores the clinic's regular weekly operating schedule across
--              Monday (1) through Sunday (7) in Asia/Bangkok (1 row per weekday).
--              Used by Domain 02 (Appointments) alongside clinic_closures to
--              validate booking windows.
-- =============================================================================

CREATE TABLE clinic_business_hours (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Weekday & Operating Window (ISO-8601: 1 = Monday .. 7 = Sunday, Asia/Bangkok)
    -- is_open default is owned by seed/application layer, not SQL DEFAULT
    day_of_week SMALLINT NOT NULL,
    open_time TIME NOT NULL,
    close_time TIME NOT NULL,
    is_open BOOLEAN NOT NULL,

    -- Audit Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named CHECK Constraints
    CONSTRAINT chk_clinic_business_hours_day_of_week CHECK (
        day_of_week BETWEEN 1 AND 7
    ),
    CONSTRAINT chk_clinic_business_hours_time_range CHECK (
        close_time > open_time
        AND close_time < TIME '24:00:00'
        AND EXTRACT(SECOND FROM open_time) = 0
        AND EXTRACT(SECOND FROM close_time) = 0
    )
);
