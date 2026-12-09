-- =============================================================================
-- Indexes
-- Enforces per-species breed uniqueness.
-- =============================================================================

-- Composite UNIQUE index ensuring breed codes are unique case-insensitively within each species
CREATE UNIQUE INDEX IF NOT EXISTS uq_pet_breeds_species_code
    ON pet_breeds (species_id, LOWER(code));