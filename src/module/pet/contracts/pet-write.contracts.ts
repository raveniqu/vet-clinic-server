import { t } from "elysia"

const PetSexSchema = t.Union([t.Literal("MALE"), t.Literal("FEMALE"), t.Literal("UNKNOWN")])

const PetReproductiveStatusSchema = t.Union([t.Literal("NEUTERED"), t.Literal("INTACT"), t.Literal("UNKNOWN")])

const PetTemperamentSchema = t.Union([t.Literal("DOCILE"), t.Literal("NERVOUS"), t.Literal("AGGRESSIVE"), t.Literal("NEEDS_MUZZLE")])

export const PetStatusSchema = t.Union([t.Literal("ACTIVE"), t.Literal("INACTIVE"), t.Literal("LOST"), t.Literal("TRANSFERRED"), t.Literal("DECEASED")])

// Allow blank/whitespace strings through wire validation so domain coerces them to null,
// while malformed non-blank values fail wire validation with 400.
const DateOfBirthWireSchema = t.Union([t.String({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" }), t.String({ pattern: "^\\s*$" })])
const MicrochipWireSchema = t.Union([t.String({ pattern: "^[0-9]{15}$" }), t.String({ pattern: "^\\s*$" })])

// Use t.Number + multipleOf: 1 because Elysia 1.4 coerces numeric strings (e.g. "1") for t.Integer even with normalize: false.
const PositiveIntBodySchema = t.Number({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER, multipleOf: 1 })

export const RegisterPetBodySchema = t.Object(
	{
		owner_id: PositiveIntBodySchema,
		name: t.String({ maxLength: 150 }),
		species_id: PositiveIntBodySchema,
		breed_id: t.Optional(t.Nullable(PositiveIntBodySchema)),
		sex: PetSexSchema,
		reproductive_status: PetReproductiveStatusSchema,
		date_of_birth: t.Optional(t.Nullable(DateOfBirthWireSchema)),
		is_estimated_date_of_birth: t.Optional(t.Boolean()),
		color: t.Optional(t.Nullable(t.String({ maxLength: 50 }))),
		temperament: PetTemperamentSchema,
		initial_allergy_history: t.Optional(t.Nullable(t.String())),
		initial_medical_history: t.Optional(t.Nullable(t.String())),
		microchip_number: t.Optional(t.Nullable(MicrochipWireSchema)),
		registration_weight_kg: t.Optional(t.Nullable(t.Number())),
	},
	{ additionalProperties: false }
)

export const UpdatePetBodySchema = t.Object(
	{
		owner_id: PositiveIntBodySchema,
		name: t.String({ maxLength: 150 }),
		species_id: PositiveIntBodySchema,
		breed_id: t.Optional(t.Nullable(PositiveIntBodySchema)),
		sex: PetSexSchema,
		reproductive_status: PetReproductiveStatusSchema,
		date_of_birth: t.Optional(t.Nullable(DateOfBirthWireSchema)),
		is_estimated_date_of_birth: t.Optional(t.Boolean()),
		color: t.Optional(t.Nullable(t.String({ maxLength: 50 }))),
		temperament: PetTemperamentSchema,
		microchip_number: t.Optional(t.Nullable(MicrochipWireSchema)),
	},
	{ additionalProperties: false }
)

export const UpdatePetStatusBodySchema = t.Object(
	{
		status: PetStatusSchema,
	},
	{ additionalProperties: false }
)

export const RegisterPetResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
	},
	{ additionalProperties: false }
)

export const PetIdParamsSchema = t.Object({
	id: t.String(),
})

export type RegisterPetBody = typeof RegisterPetBodySchema.static
export type UpdatePetBody = typeof UpdatePetBodySchema.static
export type UpdatePetStatusBody = typeof UpdatePetStatusBodySchema.static
export type RegisterPetResponse = typeof RegisterPetResponseSchema.static
