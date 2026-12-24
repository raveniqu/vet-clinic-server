import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import { type GetClinicBusinessHoursResponse, UpdateClinicBusinessHoursBodySchema } from "src/module/clinic-settings/contracts/clinic-business-hours.contracts"
import type { UpdateClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import type { GetClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"

export type ClinicBusinessHoursRoutesDeps = {
	readonly getClinicBusinessHoursService: GetClinicBusinessHoursUseCase
	readonly updateClinicBusinessHoursService: UpdateClinicBusinessHoursUseCase
}

const logger = getLogger(["app", "clinic-settings"])

type BusinessHoursRouteAction = "retrieve_business_hours" | "update_business_hours"

const ACTION_LOG_MESSAGES: Record<BusinessHoursRouteAction, { readonly abort: string; readonly fail: string }> = {
	retrieve_business_hours: { abort: "Clinic business hours retrieval aborted by client", fail: "Failed to retrieve clinic business hours: {reason}" },
	update_business_hours: { abort: "Clinic business hours update aborted by client", fail: "Failed to update clinic business hours: {reason}" },
}

export function createClinicBusinessHoursRoutes(deps: ClinicBusinessHoursRoutesDeps) {
	return new Elysia({ name: "clinic-business-hours-routes", normalize: false })
		.use(newAuthPlugin())
		.get("/api/v1/clinic-settings/business-hours", async ({ set, ctx }): Promise<GetClinicBusinessHoursResponse | ErrorResponseBody> => {
			const result = await deps.getClinicBusinessHoursService.execute(ctx)

			return result.match<GetClinicBusinessHoursResponse | ErrorResponseBody>(
				(items) => {
					set.status = 200
					return {
						business_hours: items.map((item) => ({
							id: item.id,
							day_of_week: item.dayOfWeek,
							open_time: item.openTime,
							close_time: item.closeTime,
							is_open: item.isOpen,
							created_at: item.createdAt,
							updated_at: item.updatedAt,
						})),
					}
				},
				(error) => handleAbortOrUnexpected(error, "retrieve_business_hours", set)
			)
		})
		.put(
			"/api/v1/clinic-settings/business-hours",
			async ({ body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const result = await deps.updateClinicBusinessHoursService.execute(ctx, {
					items: body.business_hours.map((item) => ({
						id: item.id,
						openTime: item.open_time,
						closeTime: item.close_time,
						isOpen: item.is_open,
					})),
				})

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
						return handleAbortOrUnexpected(error, "update_business_hours", set)
					}
				)
			},
			{ body: UpdateClinicBusinessHoursBodySchema }
		)
}

export type ClinicBusinessHoursRoutes = ReturnType<typeof createClinicBusinessHoursRoutes>

function handleAbortOrUnexpected(
	error: { readonly code: string; readonly message: string },
	action: BusinessHoursRouteAction,
	set: { status?: number | string }
): ErrorResponseBody {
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
