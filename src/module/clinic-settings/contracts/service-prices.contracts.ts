import { t } from "elysia"

import { MAX_SERVICE_PRICE_REASON_LENGTH } from "src/module/clinic-settings/domain/service-price.domain"
import { InitialServicePriceStatusSchema, ServicePriceItemResponseSchema, ServicePriceStatusSchema, StrictPositiveIntSchema } from "./service-catalogs.contracts"

export const ServicePriceIdParamsSchema = t.Object({
	id: t.String(),
})

export const ListServicePricesQuerySchema = t.Object(
	{
		service_catalog_id: t.Optional(t.String()),
		status: t.Optional(ServicePriceStatusSchema),
	},
	{ additionalProperties: false }
)

export const TransitionServicePriceStatusSchema = t.Union([t.Literal("ACTIVE"), t.Literal("ENDED"), t.Literal("CANCELLED")])

export const CreateServicePriceBodySchema = t.Object(
	{
		service_catalog_id: StrictPositiveIntSchema,
		unit_price: t.Number(),
		price_reason: t.Optional(t.Nullable(t.String({ maxLength: MAX_SERVICE_PRICE_REASON_LENGTH }))),
		effective_from: t.String({ format: "date-time" }),
		effective_to: t.Nullable(t.String({ format: "date-time" })),
		status: InitialServicePriceStatusSchema,
		auto_close_active_overlap: t.Optional(t.Boolean()),
	},
	{ additionalProperties: false }
)

export const UpdateServicePriceBodySchema = t.Object(
	{
		unit_price: t.Number(),
		price_reason: t.Nullable(t.String({ maxLength: MAX_SERVICE_PRICE_REASON_LENGTH })),
		effective_from: t.String({ format: "date-time" }),
		effective_to: t.Nullable(t.String({ format: "date-time" })),
	},
	{ additionalProperties: false }
)

export const PatchServicePriceBodySchema = t.Object(
	{
		status: TransitionServicePriceStatusSchema,
		auto_close_active_overlap: t.Optional(t.Boolean()),
	},
	{ additionalProperties: false }
)

export const CreatedServicePriceResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
	},
	{ additionalProperties: false }
)

export const ListServicePricesResponseSchema = t.Object(
	{
		service_prices: t.Array(ServicePriceItemResponseSchema),
	},
	{ additionalProperties: false }
)

export type CreatedServicePriceResponse = typeof CreatedServicePriceResponseSchema.static
export type ListServicePricesResponse = typeof ListServicePricesResponseSchema.static
