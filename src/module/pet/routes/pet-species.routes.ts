import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import {
	CreatePetBreedBodySchema,
	CreatePetSpeciesBodySchema,
	type CreatedResourceResponse,
	type ListPetBreedsResponse,
	type ListPetSpeciesResponse,
	PetSpeciesIdParamsSchema,
} from "src/module/pet/contracts/pet-species.contracts"
import type { CreatePetBreedUseCase } from "src/module/pet/use-case/command/create-pet-breed/create-pet-breed.service"
import type { CreatePetSpeciesUseCase } from "src/module/pet/use-case/command/create-pet-species/create-pet-species.service"
import type { ListPetBreedsUseCase } from "src/module/pet/use-case/query/list-pet-breeds/list-pet-breeds.service"
import type { ListPetSpeciesUseCase } from "src/module/pet/use-case/query/list-pet-species/list-pet-species.service"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"

export type PetSpeciesRoutesDeps = {
	readonly listPetSpeciesService: ListPetSpeciesUseCase
	readonly createPetSpeciesService: CreatePetSpeciesUseCase
	readonly listPetBreedsService: ListPetBreedsUseCase
	readonly createPetBreedService: CreatePetBreedUseCase
}

const CANONICAL_POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/

function parseCanonicalPositiveInt(raw: string): number | null {
	if (!CANONICAL_POSITIVE_INT_PATTERN.test(raw)) {
		return null
	}
	const parsed = Number(raw)
	if (!Number.isSafeInteger(parsed) || parsed < 1 || String(parsed) !== raw) {
		return null
	}
	return parsed
}

export function createPetSpeciesRoutes(deps: PetSpeciesRoutesDeps) {
	const logger = getLogger(["app", "pet"])

	return new Elysia({ name: "pet-species-routes", normalize: false })
		.use(newAuthPlugin())
		.get("/api/v1/pet-species", async ({ set, ctx }): Promise<ListPetSpeciesResponse | ErrorResponseBody> => {
			const result = await deps.listPetSpeciesService.execute(ctx)
			return result.match<ListPetSpeciesResponse | ErrorResponseBody>(
				(value) => {
					set.status = 200
					const species = []
					for (const item of value.species) {
						species.push({
							id: item.id,
							species_code: item.code,
							created_at: item.createdAt.toISOString(),
						})
					}
					return { species: species }
				},
				(error) => {
					if (error instanceof RequestAbortedError) {
						logger.debug("Pet species list aborted by client")
						set.status = 499
						return { error_message: "Client Closed Request" }
					}
					logger.error("Unexpected error listing pet species: {message}", { message: error.message, cause: error.cause })
					set.status = 500
					return { error_message: "Internal Server Error" }
				}
			)
		})
		.post(
			"/api/v1/pet-species",
			async ({ body, set, ctx }): Promise<CreatedResourceResponse | ErrorResponseBody> => {
				const result = await deps.createPetSpeciesService.execute(ctx, { speciesCode: body.species_code })
				return result.match<CreatedResourceResponse | ErrorResponseBody>(
					(value) => {
						logger.info("Pet species {speciesId} created", { speciesId: value.id })
						set.status = 201
						return { id: value.id }
					},
					(error) => {
						if (error instanceof DomainValidationError) {
							set.status = 422
							return { error_message: error.message }
						}
						if (error instanceof ConflictError) {
							set.status = 409
							return { error_message: error.message }
						}
						if (error instanceof RequestAbortedError) {
							logger.debug("Pet species creation aborted by client")
							set.status = 499
							return { error_message: "Client Closed Request" }
						}
						logger.error("Unexpected error creating pet species: {message}", { message: error.message, cause: error.cause })
						set.status = 500
						return { error_message: "Internal Server Error" }
					}
				)
			},
			{ body: CreatePetSpeciesBodySchema }
		)
		.get(
			"/api/v1/pet-species/:species_id/breeds",
			async ({ params, set, ctx }): Promise<ListPetBreedsResponse | ErrorResponseBody> => {
				const speciesId = parseCanonicalPositiveInt(params.species_id)
				if (speciesId === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'species_id' must be a positive integer." }
				}

				const result = await deps.listPetBreedsService.execute(ctx, { speciesId: speciesId })
				return result.match<ListPetBreedsResponse | ErrorResponseBody>(
					(value) => {
						set.status = 200
						const breeds = []
						for (const item of value.breeds) {
							breeds.push({
								id: item.id,
								breed_code: item.code,
								created_at: item.createdAt.toISOString(),
							})
						}
						return { breeds: breeds }
					},
					(error) => {
						if (error instanceof NotFoundError) {
							set.status = 404
							return { error_message: error.message }
						}
						if (error instanceof RequestAbortedError) {
							logger.debug("Pet breeds list aborted by client")
							set.status = 499
							return { error_message: "Client Closed Request" }
						}
						logger.error("Unexpected error listing pet breeds: {message}", { message: error.message, cause: error.cause })
						set.status = 500
						return { error_message: "Internal Server Error" }
					}
				)
			},
			{ params: PetSpeciesIdParamsSchema }
		)
		.post(
			"/api/v1/pet-species/:species_id/breeds",
			async ({ params, body, set, ctx }): Promise<CreatedResourceResponse | ErrorResponseBody> => {
				const speciesId = parseCanonicalPositiveInt(params.species_id)
				if (speciesId === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'species_id' must be a positive integer." }
				}

				const result = await deps.createPetBreedService.execute(ctx, { speciesId: speciesId, breedCode: body.breed_code })
				return result.match<CreatedResourceResponse | ErrorResponseBody>(
					(value) => {
						logger.info("Pet breed {breedId} created for species {speciesId}", { breedId: value.id, speciesId: speciesId })
						set.status = 201
						return { id: value.id }
					},
					(error) => {
						if (error instanceof DomainValidationError) {
							set.status = 422
							return { error_message: error.message }
						}
						if (error instanceof NotFoundError) {
							set.status = 404
							return { error_message: error.message }
						}
						if (error instanceof ConflictError) {
							set.status = 409
							return { error_message: error.message }
						}
						if (error instanceof RequestAbortedError) {
							logger.debug("Pet breed creation aborted by client")
							set.status = 499
							return { error_message: "Client Closed Request" }
						}
						logger.error("Unexpected error creating pet breed: {message}", { message: error.message, cause: error.cause })
						set.status = 500
						return { error_message: "Internal Server Error" }
					}
				)
			},
			{ params: PetSpeciesIdParamsSchema, body: CreatePetBreedBodySchema }
		)
}

export type PetSpeciesRoutes = ReturnType<typeof createPetSpeciesRoutes>
