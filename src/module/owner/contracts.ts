import { t } from "elysia"

const OwnerAddressInputSchema = t.Object(
	{
		is_default: t.Optional(t.Boolean()),
		address_line: t.String({ minLength: 1, maxLength: 255 }),
		subdistrict: t.String({ minLength: 1, maxLength: 100 }),
		district: t.String({ minLength: 1, maxLength: 100 }),
		province: t.String({ minLength: 1, maxLength: 100 }),
		postal_code: t.String({ minLength: 1, maxLength: 10 }),
	},
	{ additionalProperties: false }
)

const CreateOwnerAddressesSchema = t.Object(
	{
		residential: OwnerAddressInputSchema,
		billing: t.Optional(t.Nullable(OwnerAddressInputSchema)),
	},
	{ additionalProperties: false }
)

const CreateOwnerConsentsSchema = t.Object(
	{
		privacy_policy: t.Boolean(),
		marketing: t.Boolean(),
		appointment: t.Boolean(),
		media: t.Boolean(),
		research: t.Boolean(),
	},
	{ additionalProperties: false }
)

const AcquisitionChannelSchema = t.Union([
	t.Literal("WALK_IN"),
	t.Literal("LINE_OA"),
	t.Literal("WEB_PORTAL"),
	t.Literal("REFERRAL"),
	t.Literal("SOCIAL_MEDIA"),
	t.Literal("CAMPAIGN"),
])

// Allow blank/whitespace strings through wire validation so domain rejects them with 422, while malformed emails still fail wire validation with 400.
const EmailWireSchema = t.Union([t.String({ format: "email", maxLength: 255 }), t.String({ pattern: "^\\s*$", maxLength: 255 })])

export const RegisterIndividualOwnerBodySchema = t.Object(
	{
		type: t.Literal("INDIVIDUAL"),
		prefix: t.Union([t.Literal("MR"), t.Literal("MRS"), t.Literal("MS")]),
		first_name: t.String({ minLength: 1, maxLength: 255 }),
		last_name: t.String({ minLength: 1, maxLength: 100 }),
		tax_id: t.String({ pattern: "^[0-9]{13}$" }),
		// Wire checks YYYY-MM-DD shape only; impossible calendar or future dates fail domain validation with 422.
		date_of_birth: t.String({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" }),
		gender: t.Union([t.Literal("MALE"), t.Literal("FEMALE"), t.Literal("OTHER")]),
		phone_no: t.String({ minLength: 1, maxLength: 30 }),
		email: t.Optional(t.Nullable(EmailWireSchema)),
		line_id: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
		acquisition_channel: AcquisitionChannelSchema,
		addresses: CreateOwnerAddressesSchema,
		consents: CreateOwnerConsentsSchema,
	},
	{ additionalProperties: false }
)

export const RegisterJuristicOwnerBodySchema = t.Object(
	{
		type: t.Literal("JURISTIC"),
		prefix: t.Union([t.Literal("COMMERCIAL"), t.Literal("NON_PROFIT"), t.Literal("OTHER")]),
		first_name: t.String({ minLength: 1, maxLength: 255 }),
		tax_id: t.String({ pattern: "^[0-9]{13}$" }),
		phone_no: t.String({ minLength: 1, maxLength: 30 }),
		email: t.Optional(t.Nullable(EmailWireSchema)),
		line_id: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
		acquisition_channel: AcquisitionChannelSchema,
		addresses: CreateOwnerAddressesSchema,
		consents: CreateOwnerConsentsSchema,
	},
	{ additionalProperties: false }
)

export const RegisterOwnerBodySchema = t.Union([RegisterIndividualOwnerBodySchema, RegisterJuristicOwnerBodySchema])
export const UpdateOwnerBodySchema = RegisterOwnerBodySchema

export const RegisterOwnerResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
	},
	{ additionalProperties: false }
)

export type RegisterOwnerBody = typeof RegisterOwnerBodySchema.static
export type UpdateOwnerBody = RegisterOwnerBody
export type RegisterOwnerResponse = typeof RegisterOwnerResponseSchema.static

export const OwnerIdParamsSchema = t.Object({
	id: t.String(),
})

const OwnerProfileAddressSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		is_default: t.Boolean(),
		address_line: t.String(),
		subdistrict: t.String(),
		district: t.String(),
		province: t.String(),
		postal_code: t.String(),
	},
	{ additionalProperties: false }
)

const OwnerProfileAddressesSchema = t.Object(
	{
		residential: t.Nullable(OwnerProfileAddressSchema),
		billing: t.Nullable(OwnerProfileAddressSchema),
	},
	{ additionalProperties: false }
)

const OwnerConsentsResponseSchema = t.Object(
	{
		privacy_policy: t.Boolean(),
		marketing: t.Boolean(),
		appointment: t.Boolean(),
		media: t.Boolean(),
		research: t.Boolean(),
	},
	{ additionalProperties: false }
)

const ownerProfileCommonFields = {
	id: t.Integer({ minimum: 1 }),
	owner_code: t.String(),
	first_name: t.String(),
	tax_id: t.String(),
	phone_no: t.String(),
	email: t.Nullable(t.String()),
	line_id: t.Nullable(t.String()),
	acquisition_channel: AcquisitionChannelSchema,
	addresses: OwnerProfileAddressesSchema,
	consents: OwnerConsentsResponseSchema,
	created_at: t.String(),
	updated_at: t.String(),
}

export const GetOwnerIndividualResponseSchema = t.Object(
	{
		...ownerProfileCommonFields,
		type: t.Literal("INDIVIDUAL"),
		prefix: t.Union([t.Literal("MR"), t.Literal("MRS"), t.Literal("MS")]),
		last_name: t.Nullable(t.String()),
		date_of_birth: t.Nullable(t.String()),
		gender: t.Nullable(t.Union([t.Literal("MALE"), t.Literal("FEMALE"), t.Literal("OTHER")])),
	},
	{ additionalProperties: false }
)

export const GetOwnerJuristicResponseSchema = t.Object(
	{
		...ownerProfileCommonFields,
		type: t.Literal("JURISTIC"),
		prefix: t.Union([t.Literal("COMMERCIAL"), t.Literal("NON_PROFIT"), t.Literal("OTHER")]),
		last_name: t.Null(),
		date_of_birth: t.Null(),
		gender: t.Null(),
	},
	{ additionalProperties: false }
)

export const GetOwnerResponseSchema = t.Union([GetOwnerIndividualResponseSchema, GetOwnerJuristicResponseSchema])

export type GetOwnerResponse = typeof GetOwnerResponseSchema.static

export const ListOwnersQuerySchema = t.Object(
	{
		page: t.Optional(t.String()),
		limit: t.Optional(t.String()),
		search: t.Optional(t.String({ maxLength: 255 })),
		type: t.Optional(t.Union([t.Literal("INDIVIDUAL"), t.Literal("JURISTIC")])),
		acquisition_channel: t.Optional(AcquisitionChannelSchema),
		created_from: t.Optional(t.String()),
		created_to: t.Optional(t.String()),
		sort: t.Optional(t.Union([t.Literal("created_at:desc"), t.Literal("created_at:asc")])),
	},
	{ additionalProperties: false }
)

const OwnerDefaultAddressSchema = t.Object(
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

const listOwnerItemCommonFields = {
	id: t.Integer({ minimum: 1 }),
	owner_code: t.String(),
	first_name: t.String(),
	phone_no: t.String(),
	line_id: t.Nullable(t.String()),
	email: t.Nullable(t.String()),
	tax_id: t.String(),
	acquisition_channel: AcquisitionChannelSchema,
	created_at: t.String(),
	address: t.Nullable(OwnerDefaultAddressSchema),
	consents: OwnerConsentsResponseSchema,
}

export const ListIndividualOwnerItemSchema = t.Object(
	{
		...listOwnerItemCommonFields,
		type: t.Literal("INDIVIDUAL"),
		prefix: t.Union([t.Literal("MR"), t.Literal("MRS"), t.Literal("MS")]),
		last_name: t.Nullable(t.String()),
	},
	{ additionalProperties: false }
)

export const ListJuristicOwnerItemSchema = t.Object(
	{
		...listOwnerItemCommonFields,
		type: t.Literal("JURISTIC"),
		prefix: t.Union([t.Literal("COMMERCIAL"), t.Literal("NON_PROFIT"), t.Literal("OTHER")]),
		last_name: t.Null(),
	},
	{ additionalProperties: false }
)

export const ListOwnerItemSchema = t.Union([ListIndividualOwnerItemSchema, ListJuristicOwnerItemSchema])

export const ListOwnersResponseSchema = t.Object(
	{
		page: t.Integer({ minimum: 1 }),
		limit: t.Integer({ minimum: 1, maximum: 100 }),
		total_items: t.Integer({ minimum: 0 }),
		total_pages: t.Integer({ minimum: 0 }),
		has_next: t.Boolean(),
		has_prev: t.Boolean(),
		data: t.Array(ListOwnerItemSchema),
	},
	{ additionalProperties: false }
)

export type ListOwnersQuery = typeof ListOwnersQuerySchema.static
export type ListOwnerItem = typeof ListOwnerItemSchema.static
export type ListOwnersResponse = typeof ListOwnersResponseSchema.static
