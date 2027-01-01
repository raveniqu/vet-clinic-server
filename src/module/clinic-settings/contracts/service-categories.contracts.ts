import { t } from "elysia"

import {
	MAX_REORDERABLE_SERVICE_CATEGORIES,
	MAX_SERVICE_CATEGORY_DESCRIPTION_LENGTH,
	MAX_SERVICE_CATEGORY_DISPLAY_ORDER,
	MAX_SERVICE_CATEGORY_NAME_LENGTH,
} from "src/module/clinic-settings/domain/service-category.domain"

// Use t.Number + multipleOf: 1 because Elysia 1.4 coerces numeric strings (e.g. "1") for t.Integer even with normalize: false.
const StrictPositiveIntSchema = t.Number({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER, multipleOf: 1 })

export const ServiceCategoryIdParamsSchema = t.Object({
	id: t.String(),
})

export const CreateServiceCategoryBodySchema = t.Object(
	{
		name: t.String({ maxLength: MAX_SERVICE_CATEGORY_NAME_LENGTH }),
		description: t.Optional(t.Nullable(t.String({ maxLength: MAX_SERVICE_CATEGORY_DESCRIPTION_LENGTH }))),
		parent_category_id: StrictPositiveIntSchema,
	},
	{ additionalProperties: false }
)

export const UpdateServiceCategoryBodySchema = t.Object(
	{
		name: t.String({ maxLength: MAX_SERVICE_CATEGORY_NAME_LENGTH }),
		description: t.Nullable(t.String({ maxLength: MAX_SERVICE_CATEGORY_DESCRIPTION_LENGTH })),
		parent_category_id: t.Nullable(StrictPositiveIntSchema),
	},
	{ additionalProperties: false }
)

export const ReorderServiceCategoriesBodySchema = t.Object(
	{
		parent_category_id: t.Nullable(StrictPositiveIntSchema),
		sorted_ids: t.Array(StrictPositiveIntSchema, { minItems: 1, maxItems: MAX_REORDERABLE_SERVICE_CATEGORIES }),
	},
	{ additionalProperties: false }
)

export const ServiceCategoryItemResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		code: t.Nullable(t.String()),
		name: t.String(),
		description: t.Nullable(t.String()),
		parent_category_id: t.Nullable(t.Integer({ minimum: 1 })),
		is_custom: t.Boolean(),
		display_order: t.Integer({ minimum: 0, maximum: MAX_SERVICE_CATEGORY_DISPLAY_ORDER }),
		created_at: t.String({ format: "date-time" }),
		updated_at: t.String({ format: "date-time" }),
	},
	{ additionalProperties: false }
)

export const ServiceCategoryTreeNodeResponseSchema = t.Object(
	{
		...ServiceCategoryItemResponseSchema.properties,
		subcategories: t.Array(ServiceCategoryItemResponseSchema),
	},
	{ additionalProperties: false }
)

export const ListServiceCategoriesResponseSchema = t.Object(
	{
		service_categories: t.Array(ServiceCategoryTreeNodeResponseSchema),
	},
	{ additionalProperties: false }
)

export const CreatedServiceCategoryResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
	},
	{ additionalProperties: false }
)

export type ServiceCategoryItemResponse = typeof ServiceCategoryItemResponseSchema.static
export type ServiceCategoryTreeNodeResponse = typeof ServiceCategoryTreeNodeResponseSchema.static
export type ListServiceCategoriesResponse = typeof ListServiceCategoriesResponseSchema.static
export type CreatedServiceCategoryResponse = typeof CreatedServiceCategoryResponseSchema.static
