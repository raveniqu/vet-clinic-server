-- Index on sequence_date for date-based sequence queries and maintenance
CREATE INDEX IF NOT EXISTS idx_running_number_sequences_date
    ON running_number_sequences (sequence_date);

-- Atomic monthly sequence generation pattern in Asia/Bangkok (e.g., OWN-YYYYMM-{2_letters}NNNN):
-- INSERT INTO running_number_sequences (prefix, sequence_date, last_number)
-- VALUES ('OWN', :month_start_date, 1) -- YYYY-MM-01 in Asia/Bangkok, e.g., DATE_TRUNC('month', (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::DATE)::DATE
-- ON CONFLICT (prefix, sequence_date) DO UPDATE
-- SET last_number = running_number_sequences.last_number + 1
-- RETURNING last_number;

-- Atomic monthly sequence generation pattern (e.g., PET-YYYYMM-{2_letters}NNNN):
-- INSERT INTO running_number_sequences (prefix, sequence_date, last_number)
-- VALUES ('PET', DATE_TRUNC('month', CURRENT_DATE)::DATE, 1)
-- ON CONFLICT (prefix, sequence_date) DO UPDATE
-- SET last_number = running_number_sequences.last_number + 1
-- RETURNING last_number;