-- =============================================================================
-- Table: service_prices
-- Description: Effective-dated standard service prices in THB over half-open
--              intervals [effective_from, effective_to). Non-overlapping ACTIVE
--              intervals per service_catalog_id are serialized in application
--              transactions via FOR UPDATE on service_catalogs (see ADR-0009).
-- Requires: db/service_catalogs/schema.sql
-- =============================================================================

CREATE TABLE service_prices (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Service Reference & Standard Price (THB)
    service_catalog_id BIGINT NOT NULL REFERENCES service_catalogs(id) ON DELETE RESTRICT,
    unit_price NUMERIC(14,2) NOT NULL,
    price_reason TEXT NULL,

    -- Half-Open Effective Window [effective_from, effective_to)
    effective_from TIMESTAMPTZ NOT NULL,
    effective_to TIMESTAMPTZ NULL,

    -- Workflow Status (live/scheduled/past derived against NOW() per ADR-0009)
    status VARCHAR(20) NOT NULL,

    -- Audit Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named CHECK Constraints
    CONSTRAINT chk_service_prices_unit_price CHECK (
        unit_price >= 0
    ),
    CONSTRAINT chk_service_prices_effective_range CHECK (
        effective_to IS NULL OR effective_to > effective_from
    ),
    CONSTRAINT chk_service_prices_status CHECK (
        status IN ('DRAFT', 'ACTIVE', 'ENDED', 'CANCELLED')
    )
);
