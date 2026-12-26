import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import {
	CreateServiceCatalogBodySchema,
	type CreateServiceCatalogResponse,
	ListServiceCatalogsQuerySchema,
	type ListServiceCatalogsResponse,
	ServiceCatalogIdParamsSchema,
	type ServiceCatalogItemResponse,
	type ServicePriceItemResponse,
	UpdateServiceCatalogBodySchema,
} from "src/module/clinic-settings/contracts/service-catalogs.contracts"
import type { ServiceCatalogRecord, ServiceCatalogWithInitialPriceRecord } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServicePriceRecord } from "src/module/clinic-settings/domain/service-price.domain"
import type { CreateServiceCatalogUseCase } from "src/module/clinic-settings/use-case/command/create-service-catalog/create-service-catalog.service"
import type { UpdateServiceCatalogUseCase } from "src/module/clinic-settings/use-case/command/update-service-catalog/update-service-catalog.service"
import type { GetServiceCatalogUseCase } from "src/module/clinic-settings/use-case/query/get-service-catalog/get-service-catalog.service"
import type { ListServiceCatalogsUseCase } from "src/module/clinic-settings/use-case/query/list-service-catalogs/list-service-catalogs.service"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { parseCanonicalPositiveInt } from "src/shared/http/parse-canonical-positive-int"

export type ServiceCatalogsRoutesDeps = {
	readonly listServiceCatalogsService: ListServiceCatalogsUseCase
	readonly getServiceCatalogService: GetServiceCatalogUseCase
	readonly createServiceCatalogService: CreateServiceCatalogUseCase
	readonly updateServiceCatalogService: UpdateServiceCatalogUseCase
}

const logger = getLogger(["app", "clinic-settings"])

type ServiceCatalogRouteAction = "list_service_catalogs" | "get_service_catalog" | "create_service_catalog" | "update_service_catalog"

const ACTION_LOG_MESSAGES: Record<ServiceCatalogRouteAction, { readonly abort: string; readonly fail: string }> = {
	list_service_catalogs: { abort: "Service catalogs listing aborted by client", fail: "Failed to list service catalogs: {reason}" },
	get_service_catalog: { abort: "Service catalog lookup aborted by client", fail: "Failed to get service catalog: {reason}" },
	create_service_catalog: { abort: "Service catalog creation aborted by client", fail: "Failed to create service catalog: {reason}" },
	update_service_catalog: { abort: "Service catalog update aborted by client", fail: "Failed to update service catalog: {reason}" },
}

export function createServiceCatalogsRoutes(deps: ServiceCatalogsRoutesDeps) {
	return new Elysia({ name: "service-catalogs-routes", normalize: false })
		.use(newAuthPlugin())
		.get(
			"/api/v1/clinic-settings/service-catalogs",
			async ({ query, set, ctx }): Promise<ListServiceCatalogsResponse | ErrorResponseBody> => {
				let categoryId: number | null = null
				if (query.category_id !== undefined) {
					categoryId = parseCanonicalPositiveInt(query.category_id)
					if (categoryId === null) {
						set.status = 400
						return { error_message: "Invalid query parameter: 'category_id' must be a positive integer." }
					}
				}

				const result = await deps.listServiceCatalogsService.execute(ctx, {
					categoryId: categoryId,
					status: query.status ?? null,
				})

				return result.match<ListServiceCatalogsResponse | ErrorResponseBody>(
					(items) => {
						set.status = 200
						return { service_catalogs: items.map(toServiceCatalogResponse) }
					},
					(error) => handleAbortOrUnexpected(error, "list_service_catalogs", set)
				)
			},
			{ query: ListServiceCatalogsQuerySchema }
		)
		.get(
			"/api/v1/clinic-settings/service-catalogs/:id",
			async ({ params, set, ctx }): Promise<ServiceCatalogItemResponse | ErrorResponseBody> => {
				const id = parseCanonicalPositiveInt(params.id)
				if (id === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.getServiceCatalogService.execute(ctx, { id: id })

				return result.match<ServiceCatalogItemResponse | ErrorResponseBody>(
					(item) => {
						set.status = 200
						return toServiceCatalogResponse(item)
					},
					(error) => mapCommandError(error, "get_service_catalog", set)
				)
			},
			{ params: ServiceCatalogIdParamsSchema }
		)
		.post(
			"/api/v1/clinic-settings/service-catalogs",
			async ({ body, set, ctx }): Promise<CreateServiceCatalogResponse | ErrorResponseBody> => {
				const result = await deps.createServiceCatalogService.execute(ctx, {
					serviceName: body.service_name,
					serviceCategoryId: body.service_category_id,
					description: body.description,
					serviceDurationMinutes: body.service_duration_minutes,
					preBufferMinutes: body.pre_buffer_minutes,
					postBufferMinutes: body.post_buffer_minutes,
					requiresAppointment: body.requires_appointment,
					requiresVeterinarian: body.requires_veterinarian,
					isTaxable: body.is_taxable,
					status: body.status,
					displayOrder: body.display_order,
					initialPrice: {
						unitPrice: body.initial_price.unit_price,
						effectiveFrom: body.initial_price.effective_from,
						effectiveTo: body.initial_price.effective_to,
						status: body.initial_price.status,
						priceReason: body.initial_price.price_reason,
					},
				})

				return result.match<CreateServiceCatalogResponse | ErrorResponseBody>(
					(created) => {
						set.status = 201
						set.headers.location = `/api/v1/clinic-settings/service-catalogs/${created.id}`
						return toCreateServiceCatalogResponse(created)
					},
					(error) => mapCommandError(error, "create_service_catalog", set)
				)
			},
			{ body: CreateServiceCatalogBodySchema }
		)
		.put(
			"/api/v1/clinic-settings/service-catalogs/:id",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const id = parseCanonicalPositiveInt(params.id)
				if (id === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.updateServiceCatalogService.execute(ctx, {
					id: id,
					serviceName: body.service_name,
					serviceCategoryId: body.service_category_id,
					description: body.description,
					serviceDurationMinutes: body.service_duration_minutes,
					preBufferMinutes: body.pre_buffer_minutes,
					postBufferMinutes: body.post_buffer_minutes,
					requiresAppointment: body.requires_appointment,
					requiresVeterinarian: body.requires_veterinarian,
					isTaxable: body.is_taxable,
					status: body.status,
					displayOrder: body.display_order,
				})

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => mapCommandError(error, "update_service_catalog", set)
				)
			},
			{ params: ServiceCatalogIdParamsSchema, body: UpdateServiceCatalogBodySchema }
		)
}

export type ServiceCatalogsRoutes = ReturnType<typeof createServiceCatalogsRoutes>

export function toServicePriceResponse(item: ServicePriceRecord): ServicePriceItemResponse {
	return {
		id: item.id,
		service_catalog_id: item.serviceCatalogId,
		unit_price: item.unitPrice,
		price_reason: item.priceReason,
		effective_from: item.effectiveFrom,
		effective_to: item.effectiveTo,
		status: item.status,
		created_at: item.createdAt,
		updated_at: item.updatedAt,
	}
}

function toServiceCatalogResponse(item: ServiceCatalogRecord): ServiceCatalogItemResponse {
	return {
		id: item.id,
		service_name: item.serviceName,
		service_category_id: item.serviceCategoryId,
		category_code: item.categoryCode,
		description: item.description,
		service_duration_minutes: item.serviceDurationMinutes,
		pre_buffer_minutes: item.preBufferMinutes,
		post_buffer_minutes: item.postBufferMinutes,
		requires_appointment: item.requiresAppointment,
		requires_veterinarian: item.requiresVeterinarian,
		is_taxable: item.isTaxable,
		status: item.status,
		display_order: item.displayOrder,
		created_at: item.createdAt,
		updated_at: item.updatedAt,
	}
}

function toCreateServiceCatalogResponse(item: ServiceCatalogWithInitialPriceRecord): CreateServiceCatalogResponse {
	return {
		...toServiceCatalogResponse(item),
		initial_price: toServicePriceResponse(item.initialPrice),
	}
}

function mapCommandError(error: { readonly code: string; readonly message: string }, action: ServiceCatalogRouteAction, set: { status?: number | string }): ErrorResponseBody {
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
	action: ServiceCatalogRouteAction,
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
