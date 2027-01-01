import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import {
	CreateServiceCategoryBodySchema,
	type CreatedServiceCategoryResponse,
	type ListServiceCategoriesResponse,
	ReorderServiceCategoriesBodySchema,
	ServiceCategoryIdParamsSchema,
	type ServiceCategoryItemResponse,
	type ServiceCategoryTreeNodeResponse,
	UpdateServiceCategoryBodySchema,
} from "src/module/clinic-settings/contracts/service-categories.contracts"
import type { ServiceCategoryRecord, ServiceCategoryTreeNode } from "src/module/clinic-settings/domain/service-category.domain"
import type { CreateServiceCategoryUseCase } from "src/module/clinic-settings/use-case/command/create-service-category/create-service-category.service"
import type { DeleteServiceCategoryUseCase } from "src/module/clinic-settings/use-case/command/delete-service-category/delete-service-category.service"
import type { ReorderServiceCategoriesUseCase } from "src/module/clinic-settings/use-case/command/reorder-service-categories/reorder-service-categories.service"
import type { UpdateServiceCategoryUseCase } from "src/module/clinic-settings/use-case/command/update-service-category/update-service-category.service"
import type { ListServiceCategoriesUseCase } from "src/module/clinic-settings/use-case/query/list-service-categories/list-service-categories.service"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { parseCanonicalPositiveInt } from "src/shared/http/parse-canonical-positive-int"

export type ServiceCategoriesRoutesDeps = {
	readonly listServiceCategoriesService: ListServiceCategoriesUseCase
	readonly createServiceCategoryService: CreateServiceCategoryUseCase
	readonly updateServiceCategoryService: UpdateServiceCategoryUseCase
	readonly reorderServiceCategoriesService: ReorderServiceCategoriesUseCase
	readonly deleteServiceCategoryService: DeleteServiceCategoryUseCase
}

const logger = getLogger(["app", "clinic-settings"])

type ServiceCategoryRouteAction = "list_service_categories" | "create_service_category" | "update_service_category" | "reorder_service_categories" | "delete_service_category"

const ACTION_LOG_MESSAGES: Record<ServiceCategoryRouteAction, { readonly abort: string; readonly fail: string }> = {
	list_service_categories: { abort: "Service categories listing aborted by client", fail: "Failed to list service categories: {reason}" },
	create_service_category: { abort: "Service category creation aborted by client", fail: "Failed to create service category: {reason}" },
	update_service_category: { abort: "Service category update aborted by client", fail: "Failed to update service category: {reason}" },
	reorder_service_categories: { abort: "Service category reorder aborted by client", fail: "Failed to reorder service categories: {reason}" },
	delete_service_category: { abort: "Service category deletion aborted by client", fail: "Failed to delete service category: {reason}" },
}

export function createServiceCategoriesRoutes(deps: ServiceCategoriesRoutesDeps) {
	return new Elysia({ name: "service-categories-routes", normalize: false })
		.use(newAuthPlugin())
		.get("/api/v1/clinic-settings/service-categories", async ({ set, ctx }): Promise<ListServiceCategoriesResponse | ErrorResponseBody> => {
			const result = await deps.listServiceCategoriesService.execute(ctx)

			return result.match<ListServiceCategoriesResponse | ErrorResponseBody>(
				(nodes) => {
					set.status = 200
					return { service_categories: nodes.map(toServiceCategoryTreeNodeResponse) }
				},
				(error) => handleAbortOrUnexpected(error, "list_service_categories", set)
			)
		})
		.post(
			"/api/v1/clinic-settings/service-categories",
			async ({ body, set, ctx }): Promise<CreatedServiceCategoryResponse | ErrorResponseBody> => {
				const result = await deps.createServiceCategoryService.execute(ctx, {
					name: body.name,
					description: body.description,
					parentCategoryId: body.parent_category_id,
				})

				return result.match<CreatedServiceCategoryResponse | ErrorResponseBody>(
					(created) => {
						set.status = 201
						set.headers.location = `/api/v1/clinic-settings/service-categories/${created.id}`
						return { id: created.id }
					},
					(error) => mapCommandError(error, "create_service_category", set)
				)
			},
			{ body: CreateServiceCategoryBodySchema }
		)
		.patch(
			"/api/v1/clinic-settings/service-categories/reorder",
			async ({ body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const result = await deps.reorderServiceCategoriesService.execute(ctx, {
					parentCategoryId: body.parent_category_id,
					sortedIds: body.sorted_ids,
				})

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => mapCommandError(error, "reorder_service_categories", set)
				)
			},
			{ body: ReorderServiceCategoriesBodySchema }
		)
		.put(
			"/api/v1/clinic-settings/service-categories/:id",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const id = parseCanonicalPositiveInt(params.id)
				if (id === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.updateServiceCategoryService.execute(ctx, {
					id: id,
					name: body.name,
					description: body.description,
					parentCategoryId: body.parent_category_id,
				})

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => mapCommandError(error, "update_service_category", set)
				)
			},
			{ params: ServiceCategoryIdParamsSchema, body: UpdateServiceCategoryBodySchema }
		)
		.delete(
			"/api/v1/clinic-settings/service-categories/:id",
			async ({ params, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const id = parseCanonicalPositiveInt(params.id)
				if (id === null) {
					set.status = 400
					return { error_message: "Invalid path parameter: 'id' must be a positive integer." }
				}

				const result = await deps.deleteServiceCategoryService.execute(ctx, { id: id })

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => mapCommandError(error, "delete_service_category", set)
				)
			},
			{ params: ServiceCategoryIdParamsSchema }
		)
}

export type ServiceCategoriesRoutes = ReturnType<typeof createServiceCategoriesRoutes>

function toServiceCategoryResponse(item: ServiceCategoryRecord): ServiceCategoryItemResponse {
	return {
		id: item.id,
		code: item.code,
		name: item.name,
		description: item.description,
		parent_category_id: item.parentCategoryId,
		is_custom: item.isCustom,
		display_order: item.displayOrder,
		created_at: item.createdAt,
		updated_at: item.updatedAt,
	}
}

function toServiceCategoryTreeNodeResponse(node: ServiceCategoryTreeNode): ServiceCategoryTreeNodeResponse {
	return {
		...toServiceCategoryResponse(node),
		subcategories: node.subcategories.map(toServiceCategoryResponse),
	}
}

function mapCommandError(error: { readonly code: string; readonly message: string }, action: ServiceCategoryRouteAction, set: { status?: number | string }): ErrorResponseBody {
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
	action: ServiceCategoryRouteAction,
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
