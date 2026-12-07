import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import {
	PetIdParamsSchema,
	type RegisterPetBody,
	RegisterPetBodySchema,
	type RegisterPetResponse,
	type UpdatePetBody,
	UpdatePetBodySchema,
	UpdatePetStatusBodySchema,
} from "../contracts/pet-write.contracts"
import type { DeletePetUseCase } from "../use-case/command/delete-pet/delete-pet.service"
import type { RegisterPetRequest, RegisterPetUseCase } from "../use-case/command/register-pet/register-pet.service"
import type { UpdatePetStatusUseCase } from "../use-case/command/update-pet-status/update-pet-status.service"
import type { UpdatePetUseCase } from "../use-case/command/update-pet/update-pet.service"

export type PetWriteRoutesDeps = {
	readonly registerPetService: RegisterPetUseCase
	readonly updatePetService: UpdatePetUseCase
	readonly updatePetStatusService: UpdatePetStatusUseCase
	readonly deletePetService: DeletePetUseCase
}

const logger = getLogger(["app", "pet"])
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

function handleAbortOrUnexpected(error: Error, action: string, set: { status?: number | string }): ErrorResponseBody {
	if (error instanceof RequestAbortedError) {
		logger.warn("Pet {action} aborted by client", { action: action })
		set.status = 499
		return { error_message: "Client disconnected" }
	}
	logger.error("Unexpected error while attempting to {action} pet", {
		action: action,
		reason: error.message,
	})
	set.status = 500
	return { error_message: "Internal Server Error" }
}

function toRegisterPetRequest(body: RegisterPetBody): RegisterPetRequest {
	return {
		ownerId: body.owner_id,
		name: body.name,
		speciesId: body.species_id,
		breedId: body.breed_id ?? null,
		sex: body.sex,
		reproductiveStatus: body.reproductive_status,
		dateOfBirth: body.date_of_birth ?? null,
		isEstimatedDateOfBirth: body.is_estimated_date_of_birth ?? false,
		color: body.color ?? null,
		temperament: body.temperament,
		initialAllergyHistory: body.initial_allergy_history ?? null,
		initialMedicalHistory: body.initial_medical_history ?? null,
		microchipNumber: body.microchip_number ?? null,
		registrationWeightKg: body.registration_weight_kg ?? null,
	}
}

function toUpdatePetRequest(petId: number, body: UpdatePetBody) {
	return {
		petId: petId,
		ownerId: body.owner_id,
		name: body.name,
		speciesId: body.species_id,
		breedId: body.breed_id ?? null,
		sex: body.sex,
		reproductiveStatus: body.reproductive_status,
		dateOfBirth: body.date_of_birth ?? null,
		isEstimatedDateOfBirth: body.is_estimated_date_of_birth ?? false,
		color: body.color ?? null,
		temperament: body.temperament,
		microchipNumber: body.microchip_number ?? null,
	}
}

export function createPetWriteRoutes(deps: PetWriteRoutesDeps) {
	return new Elysia({ name: "pet-write-routes", normalize: false })
		.use(newAuthPlugin())
		.post(
			"/api/v1/pets",
			async ({ body, set, ctx }): Promise<RegisterPetResponse | ErrorResponseBody> => {
				const result = await deps.registerPetService.execute(ctx, toRegisterPetRequest(body))

				return result.match<RegisterPetResponse | ErrorResponseBody>(
					(created) => {
						set.status = 201
						set.headers.location = `/api/v1/pets/${created.id}`
						return { id: created.id }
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
						return handleAbortOrUnexpected(error, "register", set)
					}
				)
			},
			{ body: RegisterPetBodySchema }
		)
		.put(
			"/api/v1/pets/:id",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const petId = parseCanonicalPositiveInt(params.id)
				if (petId === null) {
					set.status = 400
					return { error_message: "Invalid pet id." }
				}

				const result = await deps.updatePetService.execute(ctx, toUpdatePetRequest(petId, body))

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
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
						return handleAbortOrUnexpected(error, "update", set)
					}
				)
			},
			{ params: PetIdParamsSchema, body: UpdatePetBodySchema }
		)
		.patch(
			"/api/v1/pets/:id",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const petId = parseCanonicalPositiveInt(params.id)
				if (petId === null) {
					set.status = 400
					return { error_message: "Invalid pet id." }
				}

				const result = await deps.updatePetStatusService.execute(ctx, {
					petId: petId,
					status: body.status,
				})

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => {
						if (error instanceof NotFoundError) {
							set.status = 404
							return { error_message: error.message }
						}
						return handleAbortOrUnexpected(error, "update-status", set)
					}
				)
			},
			{ params: PetIdParamsSchema, body: UpdatePetStatusBodySchema }
		)
		.delete(
			"/api/v1/pets/:id",
			async ({ params, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const petId = parseCanonicalPositiveInt(params.id)
				if (petId === null) {
					set.status = 400
					return { error_message: "Invalid pet id." }
				}

				const result = await deps.deletePetService.execute(ctx, { petId: petId })

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => handleAbortOrUnexpected(error, "delete", set)
				)
			},
			{ params: PetIdParamsSchema }
		)
}

export type PetWriteRoutes = ReturnType<typeof createPetWriteRoutes>
