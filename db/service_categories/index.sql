-- =============================================================================
-- Indexes: service_categories
-- Description: Enforces unique standard category codes, global case-insensitive
--              category name uniqueness, and parent hierarchy lookup.
-- Requires: db/service_categories/schema.sql
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_categories_code
    ON service_categories (code)
    WHERE code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_categories_name_lower
    ON service_categories (LOWER(name));

CREATE INDEX IF NOT EXISTS idx_service_categories_parent_category_id
    ON service_categories (parent_category_id)
    WHERE parent_category_id IS NOT NULL;
