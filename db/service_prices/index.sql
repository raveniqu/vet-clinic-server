-- =============================================================================
-- Indexes: service_prices
-- Description: Supports catalog/status filtered price queries and active
--              overlap checks under FOR UPDATE catalog locks.
-- Requires: db/service_prices/schema.sql
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_service_prices_catalog_status_effective
    ON service_prices (service_catalog_id, status, effective_from DESC);
