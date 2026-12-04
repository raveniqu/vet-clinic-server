# Vet Clinic Server

Backend for a veterinary clinic. This glossary fixes the words the team uses, so each environment and domain concept has exactly one name.

## Language

**DEV**:
The shared development environment hosted on the VPS, used by engineers and by the automated regression tests alike. It holds development data only.
_Avoid_: dev server, the server, staging

**Owner**:
An individual person (`INDIVIDUAL`) or juristic organization (`JURISTIC`) registered as a pet's owner; its type (`INDIVIDUAL` or `JURISTIC`) is immutable after registration.
_Avoid_: Client, Customer

**Owner Code**:
The monthly sequential business identifier (`OWN-YYYYMM-{2_letters}NNNN` in `Asia/Bangkok`) assigned to an **Owner**, combining the registration year-month, two random uppercase English letters, and a zero-padded sequence number.
_Avoid_: Code, Running Number

**Tax ID**:
The 13-digit identifier of an **Owner** — a Thai National ID for `INDIVIDUAL` owners, or a juristic registration number for `JURISTIC` owners.
_Avoid_: National ID, Citizen ID

**PDPA Consent**:
An immutable append-only opt-in or opt-out record for an **Owner** across two categories (`PRIVACY_POLICY` and `APPOINTMENT`); `PRIVACY_POLICY` must remain granted from registration onward, and new records are appended only when a category's choice changes.
_Avoid_: Consent Flag

**Default Address**:
The single active primary address (either residential or billing) designated for an **Owner**; an **Owner** has at most one.
_Avoid_: Primary Address, Main Address

**Active Owner**:
An **Owner** currently visible to clinic operations and searches whose unique identifiers remain reserved.
_Avoid_: Live Owner

**Soft Delete**:
The one-way removal of an **Owner** and their addresses (including clearing any **Default Address**) that hides them from clinic operations, frees their **Tax ID** and contact identifiers for re-registration as a new **Owner**, and preserves their immutable **PDPA Consent** history.
_Avoid_: Archive, Purge, Hard Delete
