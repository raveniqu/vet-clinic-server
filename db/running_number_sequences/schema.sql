-- =============================================================================
-- Table: running_number_sequences
-- Description: Stores monthly and daily running sequence counters for formatted
--              business codes (e.g., OWN-YYYYMM-{2_letters}NNNN,
--              PET-YYYYMM-{2_letters}NNNN).
-- =============================================================================
CREATE TABLE running_number_sequences (
    prefix VARCHAR(20) NOT NULL,
    -- Period start date: YYYY-MM-01 (monthly, e.g., OWN, PET) or YYYY-MM-DD (daily)
    sequence_date DATE NOT NULL,
    last_number BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT pk_running_number_sequences PRIMARY KEY (prefix, sequence_date)
);