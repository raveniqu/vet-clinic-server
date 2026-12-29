import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import type { ServicePriceItemResponse } from "src/module/clinic-settings/contracts/service-catalogs.contracts"
import {
	CreateServicePriceBodySchema,
	ListServicePricesQuerySchema,
	type ListServicePricesResponse,
	PatchServicePriceBodySchema,
	ServicePriceIdParamsSchema,
	UpdateServicePriceBodySchema,
} from "src/module/clinic-settings/contracts/service-prices.contracts"
import { toServicePriceResponse } from "src/module/clinic-settings/routes/service-catalogs.routes"
import type { CreateServicePriceUseCase } from "src/module/clinic-settings/use-case/command/create-service-price/create-service-price.service"
import type { TransitionServicePriceStatusUseCase } from "src/module/clinic-settings/use-case/command/transition-service-price-status/transition-service-price-status.service"
import type { UpdateServicePriceUseCase } from "src/module/clinic-settings/use-case/command/update-service-price/update-service-price.service"
import type { ListServicePricesUseCase } from "src/module/clinic-settings/use-case/query/list-service-prices/list-service-prices.service"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { parseCanonicalPositiveInt } from "src/shared/http/parse-canonical-positive-int"

export type ServicePricesRoutesDeps = {
	readonly listServicePricesService: ListServicePricesUseCase
	readonly createServicePriceService: CreateServicePriceUseCase
	readonly updateServicePriceService: UpdateServicePriceUseCase
	readonly transitionServicePriceStatusService: TransitionServicePriceStatusUseCase
}

const logger = getLogger(["app", "clinic-settings"])

type ServicePriceRouteAction = "list_service_prices" | "create_service_price" | "update_service_price" | "transition_service_price_status"

const ACTION_LOG_MESSAGES: Record<ServicePriceRouteAction, { readonly abort: string; readonly fail: string }> = {
	list_service_prices: { abort: "Service prices listing aborted by client", fail: "Failed to list service prices: {reason}" },
	create_service_price: { abort: "Service price creation aborted by client", fail: "Failed to create service price: {reason}" },
	update_service_price: { abort: "Service price update aborted by client", fail: "Failed to update service price: {reason}" },
	transition_service_price_status: {
		abort: "Service price status transition aborted by client",
		fail: "Failed to transition service price status: {reason}",
	},
}

export function createServicePricesRoutes(deps: ServicePricesRoutesDeps) {
	return new Elysia({ name: "service-prices-routes", normalize: false })
		.use(newAuthPlugin())
		.get(
			"/api/v1/clinic-settings/service-prices",
			async ({ query, set, ctx }): Promise<ListServicePricesResponse | ErrorResponseBody> => {
				let serviceCatalogId: number | null = null
				if (query.service_catalog_id !== undefined) {
					serviceCatalogId = parseCanonicalPositiveInt(query.service_catalog_id)
					if (serviceCatalogId === null) {
						set.status = 400
						return { error_message: "Invalid query parameter: 'service_catalog_id' must be a positive integer." }
					}
				}

				const result = await deps.listServicePricesService.execute(ctx, {
					serviceCatalogId: serviceCatalogId,
					status: query.status ?? null,
				})

				return result.match<ListServicePricesResponse | ErrorResponseBody>(
					(items) => {
						set.status = 200
						return { service_prices: items.map(toServicePriceResponse) }
					},
					(error) => handleAbortOrUnexpected(error, "list_service_prices", set)
				)
			},
			{ query: ListServicePricesQuerySchema }
		)
		.post(
			"/api/v1/clinic-settings/service-prices",
			async ({ body, set, ctx }): Promise<ServicePriceItemResponse | ErrorResponseBody> => {
				const result = await deps.createServicePriceService.execute(ctx, {
					serviceCatalogId: body.service_catalog_id,
					unitPrice: body.unit_price,
					priceReason: body.price_reason,
					effectiveFrom: body.effective_from,
					effectiveTo: body.effective_to,
					status: body.status,
					autoCloseActiveOverlap: body.auto_close_active_overlap,
				})

				return result.match<ServicePriceItemResponse | ErrorResponseBody>(
					(created) => {
						set.status = 201
						set.headers.location = `/api/v1/clinic-settings/service-prices/${created.id}`
						return toServicePriceResponse(created)
					},
					(error) => mapCommandError(error, "create_service_price", set)
				)
			},
			{ body: CreateServicePriceBodySchema }
		)
		.put(
			"/api/v1/clinic-settings/service-prices/:id",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const id = parseCanonicalPositiveInt(params.id)
				if (id === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.updateServicePriceService.execute(ctx, {
					id: id,
					unitPrice: body.unit_price,
					priceReason: body.price_reason,
					effectiveFrom: body.effective_from,
					effectiveTo: body.effective_to,
				})

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => mapCommandError(error, "update_service_price", set)
				)
			},
			{ params: ServicePriceIdParamsSchema, body: UpdateServicePriceBodySchema }
		)
		.patch(
			"/api/v1/clinic-settings/service-prices/:id",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const id = parseCanonicalPositiveInt(params.id)
				if (id === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.transitionServicePriceStatusService.execute(ctx, {
					id: id,
					status: body.status,
					autoCloseActiveOverlap: body.auto_close_active_overlap,
				})

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => mapCommandError(error, "transition_service_price_status", set)
				)
			},
			{ params: ServicePriceIdParamsSchema, body: PatchServicePriceBodySchema }
		)
}

export type ServicePricesRoutes = ReturnType<typeof createServicePricesRoutes>

function mapCommandError(error: { readonly code: string; readonly message: string }, action: ServicePriceRouteAction, set: { status?: number | string }): ErrorResponseBody {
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
	return handleAbortOrUnexpected(error, action, set)
}

function handleAbortOrUnexpected(
	error: { readonly code: string; readonly message: string },
	action: ServicePriceRouteAction,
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
