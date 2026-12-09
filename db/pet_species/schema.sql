-- =============================================================================
-- Table: pet_species
-- Description: Master registry of standard and clinic-defined pet species.
-- =============================================================================

CREATE TABLE pet_species (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Species Identification & Grouping
    code VARCHAR(30) NOT NULL,
    "group" VARCHAR(25) NOT NULL,
    is_custom BOOLEAN NOT NULL DEFAULT FALSE,

    -- Audit Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named CHECK Constraints
    CONSTRAINT chk_pet_species_group CHECK (
        "group" IN ('CANINE', 'FELINE', 'EXOTIC')
    )
);