-- =============================================================================
-- Table: pet_breeds
-- Description: Master registry of standard and custom pet breeds linked to species.
-- Requires: db/pet_species/schema.sql (species_id references pet_species.id)
-- =============================================================================

CREATE TABLE pet_breeds (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Foreign Key & Breed Identification
    species_id BIGINT NOT NULL REFERENCES pet_species (id) ON DELETE RESTRICT,
    code VARCHAR(150) NOT NULL,
    is_custom BOOLEAN NOT NULL DEFAULT FALSE,

    -- Audit Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);