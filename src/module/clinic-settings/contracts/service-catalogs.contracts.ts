import { t } from "elysia"

import {
	MAX_SERVICE_BUFFER_MINUTES,
	MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH,
	MAX_SERVICE_CATALOG_DISPLAY_ORDER,
	MAX_SERVICE_CATALOG_NAME_LENGTH,
	MAX_SERVICE_DURATION_MINUTES,
	MIN_SERVICE_BUFFER_MINUTES,
	MIN_SERVICE_DURATION_MINUTES,
} from "src/module/clinic-settings/domain/service-catalog.domain"
import { MAX_SERVICE_PRICE_REASON_LENGTH } from "src/module/clinic-settings/domain/service-price.domain"

// Use t.Number + multipleOf: 1 because Elysia 1.4 coerces numeric strings (e.g. "1") for t.Integer even with normalize: false.
export const StrictPositiveIntSchema = t.Number({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER, multipleOf: 1 })
const StrictDurationSchema = t.Number({ minimum: MIN_SERVICE_DURATION_MINUTES, maximum: MAX_SERVICE_DURATION_MINUTES, multipleOf: 1 })
const StrictBufferSchema = t.Number({ minimum: MIN_SERVICE_BUFFER_MINUTES, maximum: MAX_SERVICE_BUFFER_MINUTES, multipleOf: 1 })
const StrictDisplayOrderSchema = t.Number({ minimum: 0, maximum: MAX_SERVICE_CATALOG_DISPLAY_ORDER, multipleOf: 1 })

export const ServiceCatalogStatusSchema = t.Union([t.Literal("DRAFT"), t.Literal("ACTIVE"), t.Literal("SUSPENDED"), t.Literal("DISCONTINUED")])
export const ServicePriceStatusSchema = t.Union([t.Literal("DRAFT"), t.Literal("ACTIVE"), t.Literal("ENDED"), t.Literal("CANCELLED")])
export const InitialServicePriceStatusSchema = t.Union([t.Literal("DRAFT"), t.Literal("ACTIVE")])

export const ServiceCatalogIdParamsSchema = t.Object({
	id: t.String(),
})

export const ListServiceCatalogsQuerySchema = t.Object(
	{
		category_id: t.Optional(t.String()),
		status: t.Optional(ServiceCatalogStatusSchema),
	},
	{ additionalProperties: false }
)

export const CreateInitialServicePriceBodySchema = t.Object(
	{
		unit_price: t.Number(),
		effective_from: t.String({ format: "date-time" }),
		effective_to: t.Nullable(t.String({ format: "date-time" })),
		status: InitialServicePriceStatusSchema,
		price_reason: t.Optional(t.Nullable(t.String({ maxLength: MAX_SERVICE_PRICE_REASON_LENGTH }))),
	},
	{ additionalProperties: false }
)

export const CreateServiceCatalogBodySchema = t.Object(
	{
		service_name: t.String({ maxLength: MAX_SERVICE_CATALOG_NAME_LENGTH }),
		service_category_id: StrictPositiveIntSchema,
		description: t.Optional(t.Nullable(t.String({ maxLength: MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH }))),
		service_duration_minutes: StrictDurationSchema,
		pre_buffer_minutes: t.Optional(StrictBufferSchema),
		post_buffer_minutes: t.Optional(StrictBufferSchema),
		requires_appointment: t.Optional(t.Boolean()),
		requires_veterinarian: t.Optional(t.Boolean()),
		is_taxable: t.Optional(t.Boolean()),
		status: t.Optional(ServiceCatalogStatusSchema),
		display_order: t.Optional(StrictDisplayOrderSchema),
		initial_price: CreateInitialServicePriceBodySchema,
	},
	{ additionalProperties: false }
)

export const UpdateServiceCatalogBodySchema = t.Object(
	{
		service_name: t.String({ maxLength: MAX_SERVICE_CATALOG_NAME_LENGTH }),
		service_category_id: StrictPositiveIntSchema,
		description: t.Nullable(t.String({ maxLength: MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH })),
		service_duration_minutes: StrictDurationSchema,
		pre_buffer_minutes: StrictBufferSchema,
		post_buffer_minutes: StrictBufferSchema,
		requires_appointment: t.Boolean(),
		requires_veterinarian: t.Boolean(),
		is_taxable: t.Boolean(),
		status: ServiceCatalogStatusSchema,
		display_order: StrictDisplayOrderSchema,
	},
	{ additionalProperties: false }
)

export const ServicePriceItemResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		service_catalog_id: t.Integer({ minimum: 1 }),
		unit_price: t.Number({ minimum: 0 }),
		price_reason: t.Nullable(t.String()),
		effective_from: t.String({ format: "date-time" }),
		effective_to: t.Nullable(t.String({ format: "date-time" })),
		status: ServicePriceStatusSchema,
		created_at: t.String({ format: "date-time" }),
		updated_at: t.String({ format: "date-time" }),
	},
	{ additionalProperties: false }
)

export const ServiceCatalogItemResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		service_name: t.String(),
		service_category_id: t.Integer({ minimum: 1 }),
		category_code: t.Nullable(t.String()),
		description: t.Nullable(t.String()),
		service_duration_minutes: t.Integer({ minimum: MIN_SERVICE_DURATION_MINUTES, maximum: MAX_SERVICE_DURATION_MINUTES }),
		pre_buffer_minutes: t.Integer({ minimum: MIN_SERVICE_BUFFER_MINUTES, maximum: MAX_SERVICE_BUFFER_MINUTES }),
		post_buffer_minutes: t.Integer({ minimum: MIN_SERVICE_BUFFER_MINUTES, maximum: MAX_SERVICE_BUFFER_MINUTES }),
		requires_appointment: t.Boolean(),
		requires_veterinarian: t.Boolean(),
		is_taxable: t.Boolean(),
		status: ServiceCatalogStatusSchema,
		display_order: t.Integer({ minimum: 0, maximum: MAX_SERVICE_CATALOG_DISPLAY_ORDER }),
		created_at: t.String({ format: "date-time" }),
		updated_at: t.String({ format: "date-time" }),
	},
	{ additionalProperties: false }
)

export const CreateServiceCatalogResponseSchema = t.Object(
	{
		...ServiceCatalogItemResponseSchema.properties,
		initial_price: ServicePriceItemResponseSchema,
	},
	{ additionalProperties: false }
)

export const ListServiceCatalogsResponseSchema = t.Object(
	{
		service_catalogs: t.Array(ServiceCatalogItemResponseSchema),
	},
	{ additionalProperties: false }
)

export type ServicePriceItemResponse = typeof ServicePriceItemResponseSchema.static
export type ServiceCatalogItemResponse = typeof ServiceCatalogItemResponseSchema.static
export type CreateServiceCatalogResponse = typeof CreateServiceCatalogResponseSchema.static
export type ListServiceCatalogsResponse = typeof ListServiceCatalogsResponseSchema.static
