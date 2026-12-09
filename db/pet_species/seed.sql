-- =============================================================================
-- Seed: pet_species
-- Description: Idempotent master data seed for standard pet species.
-- Requires: db/pet_species/schema.sql
-- Requires: db/pet_species/index.sql
-- =============================================================================

INSERT INTO pet_species (code, "group", is_custom)
VALUES
    ('สุนัข', 'CANINE', FALSE),
    ('แมว', 'FELINE', FALSE),
    ('กระต่าย', 'EXOTIC', FALSE),
    ('แฮมสเตอร์', 'EXOTIC', FALSE),
    ('นก', 'EXOTIC', FALSE),
    ('งู', 'EXOTIC', FALSE),
    ('เต่า', 'EXOTIC', FALSE)
ON CONFLICT (LOWER(code)) DO UPDATE
SET
    "group" = EXCLUDED."group",
    is_custom = FALSE,
    updated_at = NOW()
WHERE pet_species.is_custom = TRUE
   OR pet_species."group" IS DISTINCT FROM EXCLUDED."group";
