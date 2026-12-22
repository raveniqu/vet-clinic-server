-- =============================================================================
-- Table: clinic_profile
-- Description: Stores the single authoritative veterinary clinic profile used
--              on receipts, tax invoices, medical certificates, and VAT defaults.
--              The entire clinic operates under the Asia/Bangkok timezone.
-- =============================================================================

CREATE TABLE clinic_profile (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Clinic Identity & Licensing
    clinic_name VARCHAR(150) NOT NULL,
    license_no VARCHAR(100) NULL,

    -- Tax & VAT Configuration
    -- tax_id is public business registration data (plaintext; not encrypted PII per ADR-0002)
    -- vat_rate default (7.00) is owned by the application layer, not SQL DEFAULT
    tax_id VARCHAR(20) NULL,
    is_vat_registered BOOLEAN NOT NULL DEFAULT FALSE,
    vat_rate NUMERIC(5,2) NOT NULL,

    -- Contact Information
    phone_no VARCHAR(30) NULL,
    line_oa_id VARCHAR(100) NULL,

    -- Physical Address (Thailand; all fields independently nullable)
    address_line VARCHAR(255) NULL,
    subdistrict VARCHAR(100) NULL,
    district VARCHAR(100) NULL,
    province VARCHAR(100) NULL,
    postal_code VARCHAR(10) NULL,

    -- Audit Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Named CHECK Constraints
    CONSTRAINT chk_clinic_profile_vat_rate CHECK (
        vat_rate >= 0 AND vat_rate <= 100
    )
);
