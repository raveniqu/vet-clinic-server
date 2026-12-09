-- =============================================================================
-- Table: pets
-- Description: Stores master pet profile records linked to an owner, including
--              physical attributes, temperament, and initial history.
-- Requires: db/owners/schema.sql (owner_id references owners.id)
-- Requires: db/pet_species/schema.sql (species_id references pet_species.id)
-- Requires: db/pet_breeds/schema.sql (breed_id references pet_breeds.id)
-- =============================================================================

CREATE TABLE pets (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Identifiers & Relationships
    code VARCHAR(30) NOT NULL UNIQUE,
    owner_id BIGINT NOT NULL REFERENCES owners (id) ON DELETE RESTRICT,
    name VARCHAR(150) NOT NULL,
    species_id BIGINT NOT NULL REFERENCES pet_species (id) ON DELETE RESTRICT,
    breed_id BIGINT NULL REFERENCES pet_breeds (id) ON DELETE RESTRICT,

    -- Demographics & Physical Attributes
    sex VARCHAR(25) NOT NULL DEFAULT 'UNKNOWN',
    reproductive_status VARCHAR(25) NOT NULL DEFAULT 'UNKNOWN',
    date_of_birth DATE NULL,
    is_estimated_date_of_birth BOOLEAN NOT NULL DEFAULT FALSE,
    color VARCHAR(50) NULL,
    temperament VARCHAR(25) NOT NULL,

    -- Initial Clinical Context & Identification
    initial_allergy_history TEXT NULL,
    initial_medical_history TEXT NULL,
    microchip_number VARCHAR(15) NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',

    -- Audit & Soft Delete Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL,

    -- Named CHECK Constraints
    CONSTRAINT chk_pets_sex CHECK (
        sex IN ('MALE', 'FEMALE', 'UNKNOWN')
    ),
    CONSTRAINT chk_pets_reproductive_status CHECK (
        reproductive_status IN ('NEUTERED', 'INTACT', 'UNKNOWN')
    ),
    CONSTRAINT chk_pets_temperament CHECK (
        temperament IN ('DOCILE', 'NERVOUS', 'AGGRESSIVE', 'NEEDS_MUZZLE')
    ),
    CONSTRAINT chk_pets_status CHECK (
        status IN ('ACTIVE', 'INACTIVE', 'LOST', 'TRANSFERRED', 'DECEASED')
    )
);