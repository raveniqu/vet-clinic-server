---
status: accepted
date: 2026-12-04
---

# Generate monthly owner codes with two CSPRNG uppercase letters

Owner business codes (`owners.code`) previously followed a daily sequential format (`OWN-YYYYMMDD-NNNN`). They now use a monthly sequence with two random uppercase English letters: `OWN-YYYYMM-{2_letters}NNNN` (for example, `OWN-202612-AB0001`).

- `running_number_sequences.sequence_date` tracks the first calendar day of the month in `Asia/Bangkok` (`YYYY-MM-01`), computed by the application `Clock` (`toBangkokDateParts(clock.now()).monthStartIso`) and passed into `RunningNumberSequenceRepository.nextNumber(ctx, "OWN", monthStartIso)`. Keeping month calculation in the application `Clock` preserves deterministic unit and integration testing across UTC/Bangkok month boundaries without depending on DB server timezone settings.
- `RegisterOwnerService` injects a `RandomLettersGenerator` port (`createCryptoRandomLettersGenerator()`) backed by `crypto.getRandomValues` with rejection sampling (`byte < 234`) across all 26 uppercase English letters `A`–`Z`, avoiding modulo bias and keeping test suites deterministic via fake generators.
- Sequences `>= 10000` continue growing without truncation via `String(sequenceNumber).padStart(4, "0")` in the backend and `[0-9]{4,}` in OpenAPI schema/test validation.
- Read and search endpoints (`GET /api/v1/owners/{id}` and `GET /api/v1/owners`) do not constrain `code` format at query time so any legacy `OWN-YYYYMMDD-NNNN` rows remain readable and searchable in code paths, while API response schemas document and enforce the new `^OWN-[0-9]{6}-[A-Z]{2}[0-9]{4,}$` contract on DEV/new writes.

## Considered options

- **Generate monthly `sequence_date` inside PostgreSQL (`DATE_TRUNC('month', CURRENT_DATE)`).** Rejected: ties sequence rollover to DB clock instead of the injected `Asia/Bangkok` `Clock`, making boundary tests flaky and dependent on DB session timezone.
- **Exclude visually ambiguous letters (`I`, `O`, `L`, `Q`) from random letter generation.** Rejected: reduces letter space unnecessarily and differs from standard `[A-Z]{2}` validation rules.
- **Map `uniq_owners_code_live` (`23505`) violation to `409 Conflict` or auto-retry.** Rejected: since sequence numbers advance strictly monotonically per `(prefix, month_start)` inside PostgreSQL, a live `code` duplicate indicates sequence-table desynchronization or misconfiguration rather than a caller duplicate, so surfacing `500 UnexpectedError` and rolling back the transaction prevents silent corruption.

## Consequences

- Daily `running_number_sequences` entries from prior versions do not collide with monthly entries, except if seeded directly on day `01` of a month; DEV/existing daily sequence rows and legacy `OWN-YYYYMMDD-NNNN` owner codes should be cleaned or migrated before running strict OpenAPI contract suites against DEV.
- Every `RegisterOwnerService` caller must explicitly pass a `RandomLettersGenerator` instance alongside `Clock`.
