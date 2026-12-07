import { t } from "elysia"

export const PetSpeciesIdParamsSchema = t.Object({
	species_id: t.String(),
})

export const CreatePetSpeciesBodySchema = t.Object(
	{
		species_code: t.String({ maxLength: 30 }),
	},
	{ additionalProperties: false }
)

export const CreatePetBreedBodySchema = t.Object(
	{
		breed_code: t.String({ maxLength: 150 }),
	},
	{ additionalProperties: false }
)

export const CreatedResourceResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
	},
	{ additionalProperties: false }
)

export const PetSpeciesItemResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		species_code: t.String(),
		created_at: t.String(),
	},
	{ additionalProperties: false }
)

export const ListPetSpeciesResponseSchema = t.Object(
	{
		species: t.Array(PetSpeciesItemResponseSchema),
	},
	{ additionalProperties: false }
)

export const PetBreedItemResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		breed_code: t.String(),
		created_at: t.String(),
	},
	{ additionalProperties: false }
)

export const ListPetBreedsResponseSchema = t.Object(
	{
		breeds: t.Array(PetBreedItemResponseSchema),
	},
	{ additionalProperties: false }
)

export type CreatedResourceResponse = typeof CreatedResourceResponseSchema.static
export type ListPetSpeciesResponse = typeof ListPetSpeciesResponseSchema.static
export type ListPetBreedsResponse = typeof ListPetBreedsResponseSchema.static
