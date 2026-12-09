-- =============================================================================
-- Indexes
-- Optimizes owner lookups and active microchip uniqueness.
-- =============================================================================

-- Foreign key lookup index
CREATE INDEX IF NOT EXISTS idx_pets_owner_id
    ON pets (owner_id)
    WHERE deleted_at IS NULL;

-- Partial UNIQUE index for ISO 11784/11785 15-digit microchip numbers
CREATE UNIQUE INDEX IF NOT EXISTS uq_pets_microchip_number
    ON pets (microchip_number)
    WHERE microchip_number IS NOT NULL AND deleted_at IS NULL;