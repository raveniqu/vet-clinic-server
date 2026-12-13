import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { type AppError, ConflictError, DomainValidationError, RequestAbortedError } from "src/core/errors"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { type EmergencyRegistrationBody, EmergencyRegistrationBodySchema, type EmergencyRegistrationResponse } from "./contracts"
import type { RegisterEmergencyRequest, RegisterEmergencyUseCase } from "./use-case/command/register-emergency/register-emergency.service"

export type EmergencyRegistrationRoutesDeps = {
	readonly registerEmergencyService: RegisterEmergencyUseCase
}

const logger = getLogger(["app", "emergency-registration"])

function handleAbortOrUnexpected(error: AppError, set: { status?: number | string }): ErrorResponseBody {
	if (error instanceof RequestAbortedError) {
		logger.warn("Emergency registration aborted by client")
		set.status = 499
		return { error_message: "Client disconnected" }
	}

	logger.error("Unexpected error during emergency registration ({errorCode}): {reason}", {
		errorCode: error.code,
		reason: error.message,
	})
	set.status = 500
	return { error_message: "Internal Server Error" }
}

function toRegisterEmergencyRequest(body: EmergencyRegistrationBody): RegisterEmergencyRequest {
	return {
		prefix: body.prefix,
		firstName: body.first_name,
		phoneNo: body.phone_no,
		petName: body.pet_name,
		petSpeciesId: body.pet_species_id,
	}
}

export function createEmergencyRegistrationRoutes(deps: EmergencyRegistrationRoutesDeps) {
	return new Elysia({ name: "emergency-registration-routes", normalize: false }).use(newAuthPlugin()).post(
		"/api/v1/emergency-registrations",
		async ({ body, set, ctx }): Promise<EmergencyRegistrationResponse | ErrorResponseBody> => {
			const result = await deps.registerEmergencyService.execute(ctx, toRegisterEmergencyRequest(body))

			return result.match<EmergencyRegistrationResponse | ErrorResponseBody>(
				(created) => {
					set.status = 201
					return {
						owner_id: created.ownerId,
						pet_id: created.petId,
					}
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
					return handleAbortOrUnexpected(error, set)
				}
			)
		},
		{ body: EmergencyRegistrationBodySchema }
	)
}

export type EmergencyRegistrationRoutes = ReturnType<typeof createEmergencyRegistrationRoutes>
