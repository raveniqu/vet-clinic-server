-- =============================================================================
-- Indexes
-- Optimizes time-series weight history lookups per pet.
-- =============================================================================

-- Composite index to rapidly retrieve latest and historical weights per pet
CREATE INDEX IF NOT EXISTS idx_pet_weights_pet_measured_at
    ON pet_weights (pet_id, measured_at DESC);