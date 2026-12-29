-- =============================================================================
-- Indexes: service_catalogs
-- Description: Enforces case-insensitive service name uniqueness per category
--              across all statuses and supports status filtering.
-- Requires: db/service_catalogs/schema.sql
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_catalogs_category_name_lower
    ON service_catalogs (service_category_id, LOWER(service_name));

CREATE INDEX IF NOT EXISTS idx_service_catalogs_status
    ON service_catalogs (status);
