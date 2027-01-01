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
The 13-digit Thai taxpayer identifier — a Thai National ID for an `INDIVIDUAL` **Owner**, a juristic registration number for a `JURISTIC` **Owner**, or the public business tax registration number on the **Clinic Profile**.
_Avoid_: National ID, Citizen ID

**PDPA Consent**:
An immutable append-only opt-in or opt-out record for an **Owner** across two categories (`PRIVACY_POLICY` and `APPOINTMENT`); standard registration requires `PRIVACY_POLICY` granted immediately, whereas **Emergency Registration** defers consent capture until full profile completion, after which `PRIVACY_POLICY` must remain granted and new records are appended only when a category's choice changes.
_Avoid_: Consent Flag

**Default Address**:
The single active primary address (either residential or billing) designated for an **Owner**; an **Owner** has at most one.
_Avoid_: Primary Address, Main Address

**Active Owner**:
An **Owner** currently visible to clinic operations and searches whose unique identifiers remain reserved.
_Avoid_: Live Owner

**Soft Delete**:
The one-way removal of an **Owner** and their addresses (including clearing any **Default Address**) that hides them from clinic operations, frees their **Tax ID** and contact identifiers for re-registration as a new **Owner**, and preserves their immutable **PDPA Consent** history; **Soft Delete** of an **Owner** is blocked while any active **Pet** remains linked to them. **Soft Delete** of a **Pet** is a one-way removal that hides the **Pet** from clinic operations, frees its microchip number for re-registration, and permanently removes its **Pet Weight** records.
_Avoid_: Archive, Purge, Hard Delete

**Pet**:
An animal registered under an **Active Owner** with a **Pet Species**, optional **Pet Breed**, physical profile, and **Pet Weight** history.
_Avoid_: Patient, Animal

**Pet Code**:
The monthly sequential business identifier (`PET-YYYYMM-{2_letters}NNNN` in `Asia/Bangkok`) assigned to a **Pet**, combining the registration year-month, two random uppercase English letters, and a zero-padded sequence number.
_Avoid_: Code, Running Number

**Pet Species**:
A standard or clinic-defined custom species classification (`CANINE`, `FELINE`, or `EXOTIC`) assigned to a **Pet**; custom entries created by clinic staff default to `EXOTIC` and are unique case-insensitively.
_Avoid_: Animal Type, Species Type

**Pet Breed**:
A standard or clinic-defined custom breed scoped to a single **Pet Species**, unique case-insensitively within that **Pet Species**.
_Avoid_: Subspecies, Variety

**Pet Weight**:
An append-only measurement in kilograms recording a **Pet**'s weight at a point in time, from which both registration weight (first recorded measurement) and latest weight (most recent measurement) are derived.
_Avoid_: Weight Log, Body Mass

**Pet Status**:
The clinic lifecycle state of a **Pet** (`ACTIVE`, `INACTIVE`, `LOST`, `TRANSFERRED`, or `DECEASED`); `TRANSFERRED` denotes a **Pet** transferred out to another clinic rather than reassigned to another **Owner** within this clinic, and status transitions are reversible without hiding or locking the record.
_Avoid_: Lifecycle Flag, Pet State

**Emergency Registration**:
An expedited single-step check-in that registers an `INDIVIDUAL` **Owner** and one **Pet** using minimal details (prefix, first name, phone number, pet name, and **Pet Species**), deferring **Tax ID**, address, and **PDPA Consent** capture until full profile completion.
_Avoid_: Emergency Owner, Quick Register, Walk-in Draft, Temporary Owner

**Staff User**:
A clinic employee authorized to sign in to clinic operations under a **Staff Role**; distinct from an **Owner**.
_Avoid_: Employee, Operator, Preset User

**Staff Role**:
The clinic role assigned to a **Staff User** (`ADMIN` or `RECEPTIONIST`) that classifies staff responsibilities and future access permissions.
_Avoid_: Permission Group, Access Level

**Session**:
An authenticated sign-in bound to a **Staff User** with a sliding idle expiration and an absolute maximum lifetime determined by whether the sign-in is persistent or limited to the current browser session.
_Avoid_: Login Token, Auth Cookie

**Clinic Profile**:
The single authoritative identity, licensing, **Tax ID**, VAT registration and default rate, contact, and address record for the veterinary clinic, referenced on receipts, tax invoices, and medical certificates.
_Avoid_: Clinic Info, Clinic Settings, Organization Profile

**Clinic Business Hours**:
The clinic's regular weekly operating schedule across Monday (`1`) through Sunday (`7`) in `Asia/Bangkok`, defining each weekday's open/closed state and single same-day opening and closing time; separate from ad-hoc holiday or temporary closures.
_Avoid_: Operating Hours, Schedule Config, Working Hours, Opening Hours

**Service Category**:
A two-level classification for clinic services consisting of 11 built-in standard root categories (which determine appointment grouping and calendar display) and clinic-created custom subcategories nested directly under a standard root; custom subcategories can be updated, reordered, or deleted when unreferenced by any **Service Catalog**, while standard roots cannot be deleted.
_Avoid_: Service Group, Service Type

**Service Catalog**:
A clinic service offering assigned to a **Service Category** with service duration, pre/post buffer durations, appointment/veterinarian/VAT-taxability flags, and a **Service Catalog Status**; never hard-deleted once created.
_Avoid_: Service Item, Treatment Catalog

**Service Catalog Status**:
The lifecycle state of a **Service Catalog** (`DRAFT`, `ACTIVE`, `SUSPENDED`, or `DISCONTINUED`); all transitions are freely reversible so accidental suspension or discontinuation can be undone.
_Avoid_: Service State, `INACTIVE`

**Service Price**:
An effective-dated standard price in THB for a **Service Catalog** over a half-open validity interval (`[effective_from, effective_to)`) with a **Service Price Status** and optional reason; editable only while `DRAFT` and immutable once published, with non-overlapping `ACTIVE` intervals enforced per **Service Catalog** and automatic closing of strictly earlier active prices when requested.
_Avoid_: Price Entry, Rate Card, Fee Schedule

**Service Price Status**:
The workflow state of a **Service Price** (`DRAFT`, `ACTIVE`, `ENDED`, or `CANCELLED`); whether a published price is currently in effect, scheduled for the future, or past its end time is derived from `effective_from` and `effective_to` against current time rather than stored as a separate `SCHEDULED` status, and `ENDED` and `CANCELLED` are terminal.
_Avoid_: `EXPIRED`, `SCHEDULED`
