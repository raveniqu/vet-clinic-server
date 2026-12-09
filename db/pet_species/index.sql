-- =============================================================================
-- Indexes
-- Enforces case-insensitive species code uniqueness.
-- =============================================================================

-- Case-insensitive unique index on species code
CREATE UNIQUE INDEX IF NOT EXISTS uq_pet_species_code_lower
    ON pet_species (LOWER(code));