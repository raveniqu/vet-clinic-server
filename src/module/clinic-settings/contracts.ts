import { t } from "elysia"

// Allow blank/whitespace strings through wire validation so domain coerces them to null, while malformed non-blank values fail with 400.
const TaxIdWireSchema = t.Union([t.String({ pattern: "^[0-9]{13}$" }), t.String({ pattern: "^\\s*$" })])
const PhoneNoWireSchema = t.Union([t.String({ pattern: "^[0-9]{9,10}$" }), t.String({ pattern: "^\\s*$" })])
const PostalCodeWireSchema = t.Union([t.String({ pattern: "^[0-9]{5}$" }), t.String({ pattern: "^\\s*$" })])

export const ClinicProfileIdParamsSchema = t.Object({
	id: t.String(),
})

export const UpdateClinicProfileBodySchema = t.Object(
	{
		clinic_name: t.String({ maxLength: 150 }),
		license_no: t.Nullable(t.String({ maxLength: 100 })),
		tax_id: t.Nullable(TaxIdWireSchema),
		is_vat_registered: t.Boolean(),
		vat_rate: t.Nullable(t.Number()),
		phone_no: t.Nullable(PhoneNoWireSchema),
		line_oa_id: t.Nullable(t.String({ maxLength: 100 })),
		address_line: t.Nullable(t.String({ maxLength: 255 })),
		subdistrict: t.Nullable(t.String({ maxLength: 100 })),
		district: t.Nullable(t.String({ maxLength: 100 })),
		province: t.Nullable(t.String({ maxLength: 100 })),
		postal_code: t.Nullable(PostalCodeWireSchema),
	},
	{ additionalProperties: false }
)

export const GetClinicProfileResponseSchema = t.Object(
	{
		id: t.Integer({ minimum: 1 }),
		clinic_name: t.String(),
		license_no: t.Nullable(t.String()),
		tax_id: t.Nullable(t.String()),
		is_vat_registered: t.Boolean(),
		vat_rate: t.Number(),
		phone_no: t.Nullable(t.String()),
		line_oa_id: t.Nullable(t.String()),
		address_line: t.Nullable(t.String()),
		subdistrict: t.Nullable(t.String()),
		district: t.Nullable(t.String()),
		province: t.Nullable(t.String()),
		postal_code: t.Nullable(t.String()),
		created_at: t.String({ format: "date-time" }),
		updated_at: t.String({ format: "date-time" }),
	},
	{ additionalProperties: false }
)

export type UpdateClinicProfileBody = typeof UpdateClinicProfileBodySchema.static
export type GetClinicProfileResponse = typeof GetClinicProfileResponseSchema.static
