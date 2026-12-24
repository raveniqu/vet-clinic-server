import { t } from "elysia"

import { HH_MM_PATTERN, MAX_WEEKDAYS } from "src/module/clinic-settings/domain/clinic-business-hours.domain"

const TimeHHmmSchema = t.String({ pattern: HH_MM_PATTERN.source })

export const UpdateClinicBusinessHourItemSchema = t.Object(
	{
		// Use t.Number + multipleOf: 1 because Elysia 1.4 coerces numeric strings (e.g. "1") for t.Integer.
		id: t.Number({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER, multipleOf: 1 }),
		open_time: TimeHHmmSchema,
		close_time: TimeHHmmSchema,
		is_open: t.Boolean(),
	},
	{ additionalProperties: false }
)

export const UpdateClinicBusinessHoursBodySchema = t.Object(
	{
		business_hours: t.Array(UpdateClinicBusinessHourItemSchema, { minItems: 1, maxItems: MAX_WEEKDAYS }),
	},
	{ additionalProperties: false }
)

export const ClinicBusinessHourItemResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		day_of_week: t.Integer({ minimum: 1, maximum: MAX_WEEKDAYS }),
		open_time: TimeHHmmSchema,
		close_time: TimeHHmmSchema,
		is_open: t.Boolean(),
		created_at: t.String({ format: "date-time" }),
		updated_at: t.String({ format: "date-time" }),
	},
	{ additionalProperties: false }
)

export const GetClinicBusinessHoursResponseSchema = t.Object(
	{
		business_hours: t.Array(ClinicBusinessHourItemResponseSchema),
	},
	{ additionalProperties: false }
)

export type GetClinicBusinessHoursResponse = typeof GetClinicBusinessHoursResponseSchema.static
