-- =============================================================================
-- Table: service_categories
-- Description: Two-level master registry of veterinary clinic service categories.
--              Stores 11 built-in standard root categories (is_custom = FALSE,
--              parent_category_id IS NULL, is_active = TRUE, semantic code) and
--              clinic-defined custom subcategories (is_custom = TRUE, nested
--              directly under a standard root, code IS NULL).
-- =============================================================================

CREATE TABLE service_categories (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Category Identity & Hierarchy
    -- code is populated only for the 11 standard root categories; custom subcategories store NULL.
    -- is_custom, is_active, and display_order defaults are owned by the seed/application layer.
    code VARCHAR(30) NULL,
    name VARCHAR(150) NOT NULL,
    description TEXT NULL,
    parent_category_id BIGINT NULL REFERENCES service_categories(id) ON DELETE RESTRICT,
    is_custom BOOLEAN NOT NULL,
    is_active BOOLEAN NOT NULL,
    display_order SMALLINT NOT NULL,

    -- Audit Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named CHECK Constraints
    CONSTRAINT chk_service_categories_no_self_parent CHECK (
        parent_category_id IS NULL OR parent_category_id <> id
    ),
    CONSTRAINT chk_service_categories_display_order CHECK (
        display_order >= 0
    ),
    CONSTRAINT chk_service_categories_standard_vs_custom CHECK (
        (
            is_custom = FALSE
            AND parent_category_id IS NULL
            AND is_active = TRUE
            AND code IN (
                'CONSULTATION',
                'HEALTH_CHECK',
                'VACCINATION',
                'MEDICAL_TREATMENT',
                'SURGERY',
                'DENTAL',
                'LABORATORY',
                'DIAGNOSTIC_IMAGING',
                'PREVENTIVE_CARE',
                'WOUND_CARE',
                'OTHER_SERVICES'
            )
        )
        OR (
            is_custom = TRUE
            AND parent_category_id IS NOT NULL
            AND code IS NULL
        )
    )
);
