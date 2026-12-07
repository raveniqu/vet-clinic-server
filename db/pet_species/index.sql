-- =============================================================================
-- Indexes
-- Optimizes species grouping filters and custom species lookups.
-- =============================================================================

-- Index for filtering species by main UI group (CANINE, FELINE, EXOTIC)
CREATE INDEX IF NOT EXISTS idx_pet_species_group
    ON pet_species ("group");

-- Case-insensitive unique index on species code
CREATE UNIQUE INDEX IF NOT EXISTS uq_pet_species_code_lower
    ON pet_species (LOWER(code));

-- Index for filtering clinic-defined custom species
CREATE INDEX IF NOT EXISTS idx_pet_species_is_custom
    ON pet_species (is_custom)
    WHERE is_custom = TRUE;