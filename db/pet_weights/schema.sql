-- =============================================================================
-- Table: pet_weights
-- Description: Append-only time-series log of pet weight measurements (in kg).
-- Requires: db/pets/schema.sql (pet_id references pets.id)
-- =============================================================================

CREATE TABLE pet_weights (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Foreign Key & Weight Measurement
    pet_id BIGINT NOT NULL REFERENCES pets (id) ON DELETE RESTRICT,
    weight_kg NUMERIC(7,3) NOT NULL,

    -- Measurement & Audit Timestamps
    measured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named CHECK Constraints
    CONSTRAINT chk_pet_weights_positive CHECK (
        weight_kg > 0
    )
);