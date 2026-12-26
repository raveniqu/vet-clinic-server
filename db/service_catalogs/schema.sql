-- =============================================================================
-- Table: service_catalogs
-- Description: Master registry of clinic services shared across Domain 02
--              (Appointments), Domain 03 (Encounters), and Domain 05 (Billing).
--              Services are never hard-deleted; lifecycle transitions use status.
-- Requires: db/service_categories/schema.sql
-- =============================================================================

CREATE TABLE service_catalogs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Service Identity & Category
    service_name VARCHAR(200) NOT NULL,
    service_category_id BIGINT NOT NULL REFERENCES service_categories(id) ON DELETE RESTRICT,
    description TEXT NULL,

    -- Duration & Buffers (minutes)
    -- Semantic defaults (buffers, flags, status, display_order) are owned by the application layer.
    service_duration_minutes SMALLINT NOT NULL,
    pre_buffer_minutes SMALLINT NOT NULL,
    post_buffer_minutes SMALLINT NOT NULL,

    -- Scheduling, Clinical & Tax Flags
    requires_appointment BOOLEAN NOT NULL,
    requires_veterinarian BOOLEAN NOT NULL,
    is_taxable BOOLEAN NOT NULL,

    -- Lifecycle & Display Order
    status VARCHAR(20) NOT NULL,
    display_order SMALLINT NOT NULL,

    -- Audit Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named CHECK Constraints
    CONSTRAINT chk_service_catalogs_duration CHECK (
        service_duration_minutes BETWEEN 1 AND 480
    ),
    CONSTRAINT chk_service_catalogs_pre_buffer CHECK (
        pre_buffer_minutes BETWEEN 0 AND 120
    ),
    CONSTRAINT chk_service_catalogs_post_buffer CHECK (
        post_buffer_minutes BETWEEN 0 AND 120
    ),
    CONSTRAINT chk_service_catalogs_status CHECK (
        status IN ('DRAFT', 'ACTIVE', 'SUSPENDED', 'DISCONTINUED')
    ),
    CONSTRAINT chk_service_catalogs_display_order CHECK (
        display_order >= 0
    )
);
