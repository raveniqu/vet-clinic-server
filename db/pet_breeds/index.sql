-- =============================================================================
-- Indexes
-- Enforces per-species breed uniqueness and optimizes species-based lookups.
-- =============================================================================

-- Composite UNIQUE index ensuring breed codes are unique case-insensitively within each species
CREATE UNIQUE INDEX IF NOT EXISTS uq_pet_breeds_species_code
    ON pet_breeds (species_id, LOWER(code));

-- Index for filtering clinic-defined custom breeds
CREATE INDEX IF NOT EXISTS idx_pet_breeds_is_custom
    ON pet_breeds (is_custom)
    WHERE is_custom = TRUE;