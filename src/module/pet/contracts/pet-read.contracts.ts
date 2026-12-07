import { t } from "elysia"

export const PetIdParamsSchema = t.Object({
	id: t.String(),
})

export const ListPetsQuerySchema = t.Object(
	{
		page: t.Optional(t.String()),
		limit: t.Optional(t.String()),
		search: t.Optional(t.String({ maxLength: 255 })),
		owner_id: t.Optional(t.String()),
		sort: t.Optional(t.Union([t.Literal("id:desc"), t.Literal("id:asc")])),
	},
	{ additionalProperties: false }
)

export type ListPetsQuery = typeof ListPetsQuerySchema.static

const PetListOwnerSummarySchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		prefix: t.String(),
		first_name: t.String(),
		last_name: t.Nullable(t.String()),
		phone_no: t.String(),
	},
	{ additionalProperties: false }
)

const PetListItemSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		pet_name: t.String(),
		pet_code: t.String(),
		species_code: t.String(),
		breed_code: t.Nullable(t.String()),
		date_of_birth: t.Nullable(t.String()),
		is_estimated_date_of_birth: t.Boolean(),
		latest_weight_kg: t.Nullable(t.Number()),
		reproductive_status: t.Union([t.Literal("NEUTERED"), t.Literal("INTACT"), t.Literal("UNKNOWN")]),
		status: t.Union([t.Literal("ACTIVE"), t.Literal("INACTIVE"), t.Literal("LOST"), t.Literal("TRANSFERRED"), t.Literal("DECEASED")]),
		created_at: t.String(),
		owner: PetListOwnerSummarySchema,
	},
	{ additionalProperties: false }
)

export const ListPetsResponseSchema = t.Object(
	{
		page: t.Integer({ minimum: 1 }),
		limit: t.Integer({ minimum: 1, maximum: 100 }),
		total_items: t.Integer({ minimum: 0 }),
		total_pages: t.Integer({ minimum: 0 }),
		has_next: t.Boolean(),
		has_prev: t.Boolean(),
		data: t.Array(PetListItemSchema),
	},
	{ additionalProperties: false }
)

export type ListPetsResponse = typeof ListPetsResponseSchema.static

export const GetPetStatisticsResponseSchema = t.Object(
	{
		total_pets: t.Integer({ minimum: 0 }),
		total_dogs: t.Integer({ minimum: 0 }),
		total_cats: t.Integer({ minimum: 0 }),
	},
	{ additionalProperties: false }
)

export type GetPetStatisticsResponse = typeof GetPetStatisticsResponseSchema.static

const PetOwnerResidentialAddressSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		address_line: t.String(),
		subdistrict: t.String(),
		district: t.String(),
		province: t.String(),
		postal_code: t.String(),
	},
	{ additionalProperties: false }
)

const PetDetailOwnerSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		type: t.Union([t.Literal("INDIVIDUAL"), t.Literal("JURISTIC")]),
		prefix: t.String(),
		first_name: t.String(),
		last_name: t.Nullable(t.String()),
		owner_code: t.String(),
		phone_no: t.String(),
		line_id: t.Nullable(t.String()),
		email: t.Nullable(t.String()),
		residential_address: t.Nullable(PetOwnerResidentialAddressSchema),
	},
	{ additionalProperties: false }
)

export const GetPetByIdResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		pet_name: t.String(),
		pet_code: t.String(),
		species_id: t.Integer({ minimum: 1 }),
		species_code: t.String(),
		species_group: t.Union([t.Literal("CANINE"), t.Literal("FELINE"), t.Literal("EXOTIC")]),
		breed_id: t.Nullable(t.Integer({ minimum: 1 })),
		breed_code: t.Nullable(t.String()),
		sex: t.Union([t.Literal("MALE"), t.Literal("FEMALE"), t.Literal("UNKNOWN")]),
		date_of_birth: t.Nullable(t.String()),
		is_estimated_date_of_birth: t.Boolean(),
		reproductive_status: t.Union([t.Literal("NEUTERED"), t.Literal("INTACT"), t.Literal("UNKNOWN")]),
		color: t.Nullable(t.String()),
		temperament: t.Union([t.Literal("DOCILE"), t.Literal("NERVOUS"), t.Literal("AGGRESSIVE"), t.Literal("NEEDS_MUZZLE")]),
		status: t.Union([t.Literal("ACTIVE"), t.Literal("INACTIVE"), t.Literal("LOST"), t.Literal("TRANSFERRED"), t.Literal("DECEASED")]),
		microchip_number: t.Nullable(t.String()),
		initial_allergy_history: t.Nullable(t.String()),
		initial_medical_history: t.Nullable(t.String()),
		registration_weight_kg: t.Nullable(t.Number()),
		latest_weight_kg: t.Nullable(t.Number()),
		created_at: t.String(),
		updated_at: t.String(),
		owner: PetDetailOwnerSchema,
	},
	{ additionalProperties: false }
)

export type GetPetByIdResponse = typeof GetPetByIdResponseSchema.static
