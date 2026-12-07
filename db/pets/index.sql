-- =============================================================================
-- Indexes
-- Optimizes owner/species lookups, active pet filtering, and microchip uniqueness.
-- =============================================================================

-- Foreign key lookup indexes
CREATE INDEX IF NOT EXISTS idx_pets_owner_id
    ON pets (owner_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pets_species_breed
    ON pets (species_id, breed_id)
    WHERE deleted_at IS NULL;

-- Partial UNIQUE index for ISO 11784/11785 15-digit microchip numbers
CREATE UNIQUE INDEX IF NOT EXISTS uq_pets_microchip_number
    ON pets (microchip_number)
    WHERE microchip_number IS NOT NULL AND deleted_at IS NULL;

-- Index for filtering active pets by status
CREATE INDEX IF NOT EXISTS idx_pets_status
    ON pets (status)
    WHERE deleted_at IS NULL;