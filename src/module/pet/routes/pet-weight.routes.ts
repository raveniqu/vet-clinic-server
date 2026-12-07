import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import { type ListPetWeightsResponse, PetWeightParamsSchema, RecordPetWeightBodySchema, type RecordPetWeightResponse } from "src/module/pet/contracts/pet-weight.contracts"
import type { RecordPetWeightUseCase } from "src/module/pet/use-case/command/record-pet-weight/record-pet-weight.service"
import type { ListPetWeightsUseCase } from "src/module/pet/use-case/query/list-pet-weights/list-pet-weights.service"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"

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

export type PetWeightRoutesDeps = {
	readonly listPetWeightsService: ListPetWeightsUseCase
	readonly recordPetWeightService: RecordPetWeightUseCase
}

type WeightRouteAction = "list" | "record"

const ACTION_LOG_MESSAGES: Record<WeightRouteAction, { readonly abort: string; readonly fail: string }> = {
	list: { abort: "Pet weight listing aborted by client", fail: "Failed to list pet weights: {reason}" },
	record: { abort: "Pet weight recording aborted by client", fail: "Failed to record pet weight: {reason}" },
}

function handleAbortOrUnexpected(error: { readonly code: string; readonly message: string }, action: WeightRouteAction, set: { status?: number | string }): ErrorResponseBody {
	const messages = ACTION_LOG_MESSAGES[action]
	if (error instanceof RequestAbortedError) {
		logger.warn(messages.abort)
		set.status = 499
		return { error_message: "Client disconnected" }
	}

	logger.error(messages.fail, {
		errorCode: error.code,
		reason: error.message,
	})
	set.status = 500
	return { error_message: "Internal Server Error" }
}

export function createPetWeightRoutes(deps: PetWeightRoutesDeps) {
	return new Elysia({ name: "pet-weight-routes", normalize: false })
		.use(newAuthPlugin())
		.get(
			"/api/v1/pets/:id/weights",
			async ({ params, set, ctx }): Promise<ListPetWeightsResponse | ErrorResponseBody> => {
				const petId = parseCanonicalPositiveInt(params.id)
				if (petId === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.listPetWeightsService.execute(ctx, { petId: petId })

				return result.match<ListPetWeightsResponse | ErrorResponseBody>(
					(listResult) => {
						set.status = 200
						return {
							weights: listResult.weights.map((item) => ({
								id: item.id,
								weight_kg: item.weightKg,
								measured_at: item.measuredAt,
								created_at: item.createdAt,
							})),
						}
					},
					(error) => {
						if (error instanceof NotFoundError) {
							set.status = 404
							return { error_message: error.message }
						}
						return handleAbortOrUnexpected(error, "list", set)
					}
				)
			},
			{ params: PetWeightParamsSchema }
		)
		.post(
			"/api/v1/pets/:id/weights",
			async ({ params, body, set, ctx }): Promise<RecordPetWeightResponse | ErrorResponseBody> => {
				const petId = parseCanonicalPositiveInt(params.id)
				if (petId === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.recordPetWeightService.execute(ctx, {
					petId: petId,
					weightKg: body.new_weight_kg,
					measuredAt: body.measured_at,
				})

				return result.match<RecordPetWeightResponse | ErrorResponseBody>(
					(created) => {
						set.status = 201
						return { id: created.id }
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
						return handleAbortOrUnexpected(error, "record", set)
					}
				)
			},
			{ params: PetWeightParamsSchema, body: RecordPetWeightBodySchema }
		)
}

export type PetWeightRoutes = ReturnType<typeof createPetWeightRoutes>
