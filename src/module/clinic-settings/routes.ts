import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { ClinicProfileIdParamsSchema, type GetClinicProfileResponse, UpdateClinicProfileBodySchema } from "./contracts"
import type { UpdateClinicProfileUseCase } from "./use-case/command/update-clinic-profile/update-clinic-profile.service"
import type { GetClinicProfileResult, GetClinicProfileUseCase } from "./use-case/query/get-clinic-profile/get-clinic-profile.service"

export type ClinicSettingsRoutesDeps = {
	readonly getClinicProfileService: GetClinicProfileUseCase
	readonly updateClinicProfileService: UpdateClinicProfileUseCase
}

const logger = getLogger(["app", "clinic-settings"])

const CANONICAL_POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/

type ClinicSettingsRouteAction = "retrieve_profile" | "update_profile"

const ACTION_LOG_MESSAGES: Record<ClinicSettingsRouteAction, { readonly abort: string; readonly fail: string }> = {
	retrieve_profile: { abort: "Clinic profile retrieval aborted by client", fail: "Failed to retrieve clinic profile: {reason}" },
	update_profile: { abort: "Clinic profile update aborted by client", fail: "Failed to update clinic profile: {reason}" },
}

export function createClinicSettingsRoutes(deps: ClinicSettingsRoutesDeps) {
	return new Elysia({ name: "clinic-settings-routes", normalize: false })
		.use(newAuthPlugin())
		.get("/api/v1/clinic-settings/profile", async ({ set, ctx }): Promise<GetClinicProfileResponse | ErrorResponseBody> => {
			const result = await deps.getClinicProfileService.execute(ctx)

			return result.match<GetClinicProfileResponse | ErrorResponseBody>(
				(profile) => {
					set.status = 200
					return toGetClinicProfileResponse(profile)
				},
				(error) => {
					if (error instanceof NotFoundError) {
						set.status = 404
						return { error_message: error.message }
					}
					return handleAbortOrUnexpected(error, "retrieve_profile", set)
				}
			)
		})
		.put(
			"/api/v1/clinic-settings/:id/profile",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const profileId = parseCanonicalPositiveInt(params.id)
				if (profileId === null) {
					set.status = 400
					return { error_message: "Invalid clinic profile id." }
				}

				const result = await deps.updateClinicProfileService.execute(ctx, {
					id: profileId,
					clinicName: body.clinic_name,
					licenseNo: body.license_no,
					taxId: body.tax_id,
					isVatRegistered: body.is_vat_registered,
					vatRate: body.vat_rate,
					phoneNo: body.phone_no,
					lineOaId: body.line_oa_id,
					addressLine: body.address_line,
					subdistrict: body.subdistrict,
					district: body.district,
					province: body.province,
					postalCode: body.postal_code,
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
						return handleAbortOrUnexpected(error, "update_profile", set)
					}
				)
			},
			{ params: ClinicProfileIdParamsSchema, body: UpdateClinicProfileBodySchema }
		)
}

export type ClinicSettingsRoutes = ReturnType<typeof createClinicSettingsRoutes>

function parseCanonicalPositiveInt(raw: string): number | null {
	if (!CANONICAL_POSITIVE_INT_PATTERN.test(raw)) {
		return null
	}
	const parsed = Number(raw)
	if (!Number.isSafeInteger(parsed) || parsed < 1 || String(parsed) !== raw) {
		return null
	}
	return parsed
}

function toGetClinicProfileResponse(profile: GetClinicProfileResult): GetClinicProfileResponse {
	return {
		id: profile.id,
		clinic_name: profile.clinicName,
		license_no: profile.licenseNo,
		tax_id: profile.taxId,
		is_vat_registered: profile.isVatRegistered,
		vat_rate: profile.vatRate,
		phone_no: profile.phoneNo,
		line_oa_id: profile.lineOaId,
		address_line: profile.addressLine,
		subdistrict: profile.subdistrict,
		district: profile.district,
		province: profile.province,
		postal_code: profile.postalCode,
		created_at: profile.createdAt,
		updated_at: profile.updatedAt,
	}
}

function handleAbortOrUnexpected(
	error: { readonly code: string; readonly message: string },
	action: ClinicSettingsRouteAction,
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
