import { t } from "elysia"

export const EmergencyRegistrationBodySchema = t.Object(
	{
		prefix: t.Union([t.Literal("MR"), t.Literal("MRS"), t.Literal("MS")]),
		first_name: t.String({ minLength: 1, maxLength: 255 }),
		phone_no: t.String({ minLength: 1, maxLength: 30 }),
		pet_name: t.String({ minLength: 1, maxLength: 150 }),
		pet_species_id: t.Number({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER, multipleOf: 1 }),
	},
	{ additionalProperties: false }
)

export const EmergencyRegistrationResponseSchema = t.Object(
	{
		owner_id: t.Integer({ minimum: 1 }),
		pet_id: t.Integer({ minimum: 1 }),
	},
	{ additionalProperties: false }
)

export type EmergencyRegistrationBody = typeof EmergencyRegistrationBodySchema.static
export type EmergencyRegistrationResponse = typeof EmergencyRegistrationResponseSchema.static
