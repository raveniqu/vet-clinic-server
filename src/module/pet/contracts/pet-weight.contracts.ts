import { t } from "elysia"

// Allow blank/whitespace strings through wire validation so domain coerces them to null, while malformed strings fail with 400.
const MeasuredAtWireSchema = t.Union([t.String({ format: "date-time" }), t.String({ pattern: "^\\s*$" })])

export const PetWeightParamsSchema = t.Object({
	id: t.String(),
})

export const RecordPetWeightBodySchema = t.Object(
	{
		new_weight_kg: t.Number(),
		measured_at: t.Optional(t.Nullable(MeasuredAtWireSchema)),
	},
	{ additionalProperties: false }
)

export const RecordPetWeightResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
	},
	{ additionalProperties: false }
)

export const PetWeightItemSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		weight_kg: t.Number(),
		measured_at: t.String({ format: "date-time" }),
		created_at: t.String({ format: "date-time" }),
	},
	{ additionalProperties: false }
)

export const ListPetWeightsResponseSchema = t.Object(
	{
		weights: t.Array(PetWeightItemSchema),
	},
	{ additionalProperties: false }
)

export type RecordPetWeightBody = typeof RecordPetWeightBodySchema.static
export type RecordPetWeightResponse = typeof RecordPetWeightResponseSchema.static
export type PetWeightItemResponse = typeof PetWeightItemSchema.static
export type ListPetWeightsResponse = typeof ListPetWeightsResponseSchema.static
