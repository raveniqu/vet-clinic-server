import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { GetOwnerParamsSchema, type GetOwnerResponse, type RegisterOwnerBody, RegisterOwnerBodySchema, type RegisterOwnerResponse } from "./contracts"
import type { RegisterOwnerRequest, RegisterOwnerUseCase } from "./use-case/command/register-owner/register-owner.service"
import type { GetOwnerByIdResult, GetOwnerByIdUseCase } from "./use-case/query/get-owner-by-id/get-owner-by-id.service"
import type { OwnerProfileAddressRecord } from "./use-case/query/owner-read.repo"

type OwnerRoutesDeps = {
	readonly registerOwnerService: RegisterOwnerUseCase
	readonly getOwnerByIdService: GetOwnerByIdUseCase
}

const CANONICAL_POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/

function parseOwnerIdParam(raw: string): number | null {
	if (!CANONICAL_POSITIVE_INT_PATTERN.test(raw)) {
		return null
	}
	const parsed = Number(raw)
	if (!Number.isSafeInteger(parsed) || parsed < 1 || String(parsed) !== raw) {
		return null
	}
	return parsed
}

function toAddressResponse(address: OwnerProfileAddressRecord | null) {
	if (address === null) {
		return null
	}
	return {
		id: address.id,
		is_default: address.isDefault,
		address_line: address.addressLine,
		subdistrict: address.subdistrict,
		district: address.district,
		province: address.province,
		postal_code: address.postalCode,
	}
}

function toGetOwnerResponse(owner: GetOwnerByIdResult): GetOwnerResponse {
	const common = {
		id: owner.id,
		owner_code: owner.ownerCode,
		first_name: owner.firstName,
		tax_id: owner.taxId,
		phone_no: owner.phoneNo,
		email: owner.email,
		line_id: owner.lineId,
		acquisition_channel: owner.acquisitionChannel,
		addresses: {
			residential: toAddressResponse(owner.addresses.residential),
			billing: toAddressResponse(owner.addresses.billing),
		},
		consents: {
			privacy_policy: owner.consents.privacyPolicy,
			marketing: owner.consents.marketing,
			appointment: owner.consents.appointment,
			media: owner.consents.media,
			research: owner.consents.research,
		},
		created_at: owner.createdAt,
		updated_at: owner.updatedAt,
	}

	if (owner.type === "INDIVIDUAL") {
		return {
			...common,
			type: "INDIVIDUAL",
			prefix: owner.prefix,
			last_name: owner.lastName,
			date_of_birth: owner.dateOfBirth,
			gender: owner.gender,
		}
	}

	return {
		...common,
		type: "JURISTIC",
		prefix: owner.prefix,
		last_name: null,
		date_of_birth: null,
		gender: null,
	}
}

const logger = getLogger(["app", "owner"])

function toRegisterOwnerRequest(body: RegisterOwnerBody): RegisterOwnerRequest {
	const common = {
		firstName: body.first_name,
		taxId: body.tax_id,
		phoneNo: body.phone_no,
		email: body.email,
		lineId: body.line_id,
		acquisitionChannel: body.acquisition_channel,
		addresses: {
			residential: {
				isDefault: body.addresses.residential.is_default,
				addressLine: body.addresses.residential.address_line,
				subdistrict: body.addresses.residential.subdistrict,
				district: body.addresses.residential.district,
				province: body.addresses.residential.province,
				postalCode: body.addresses.residential.postal_code,
			},
			billing:
				body.addresses.billing === undefined || body.addresses.billing === null
					? body.addresses.billing
					: {
							isDefault: body.addresses.billing.is_default,
							addressLine: body.addresses.billing.address_line,
							subdistrict: body.addresses.billing.subdistrict,
							district: body.addresses.billing.district,
							province: body.addresses.billing.province,
							postalCode: body.addresses.billing.postal_code,
						},
		},
		consents: {
			privacyPolicy: body.consents.privacy_policy,
			marketing: body.consents.marketing,
			appointment: body.consents.appointment,
			media: body.consents.media,
			research: body.consents.research,
		},
	}

	if (body.type === "INDIVIDUAL") {
		return {
			...common,
			type: body.type,
			prefix: body.prefix,
			lastName: body.last_name,
			dateOfBirth: body.date_of_birth,
			gender: body.gender,
		}
	}

	return {
		...common,
		type: body.type,
		prefix: body.prefix,
	}
}

function handleAbortOrUnexpected(
	error: { readonly code: string; readonly message: string },
	action: "register" | "retrieve",
	set: { status?: number | string }
): ErrorResponseBody {
	if (error instanceof RequestAbortedError) {
		logger.warn(action === "register" ? "Owner registration aborted by client" : "Owner retrieval aborted by client")
		set.status = 499
		return { error_message: "Client disconnected" }
	}

	logger.error(action === "register" ? "Failed to register owner: {reason}" : "Failed to retrieve owner: {reason}", {
		errorCode: error.code,
		reason: error.message,
	})
	set.status = 500
	return { error_message: "Internal Server Error" }
}

export function createOwnerRoutes(deps: OwnerRoutesDeps) {
	return new Elysia({ name: "owner-routes", normalize: false })
		.use(newAuthPlugin())
		.post(
			"/api/v1/owners",
			async ({ body, set, ctx }): Promise<RegisterOwnerResponse | ErrorResponseBody> => {
				const result = await deps.registerOwnerService.execute(ctx, toRegisterOwnerRequest(body))

				return result.match<RegisterOwnerResponse | ErrorResponseBody>(
					(created) => {
						set.status = 201
						set.headers.location = `/api/v1/owners/${created.id}`
						return { id: created.id }
					},
					(error) => {
						if (error instanceof DomainValidationError) {
							set.status = 422
							return { error_message: error.message }
						}
						if (error instanceof ConflictError) {
							set.status = 409
							return { error_message: error.message }
						}
						return handleAbortOrUnexpected(error, "register", set)
					}
				)
			},
			{ body: RegisterOwnerBodySchema }
		)
		.get(
			"/api/v1/owners/:id",
			async ({ params, set, ctx }): Promise<GetOwnerResponse | ErrorResponseBody> => {
				const ownerId = parseOwnerIdParam(params.id)
				if (ownerId === null) {
					set.status = 400
					return { error_message: "Invalid owner id." }
				}

				const result = await deps.getOwnerByIdService.execute(ctx, { ownerId: ownerId })

				return result.match<GetOwnerResponse | ErrorResponseBody>(
					(owner) => {
						set.status = 200
						return toGetOwnerResponse(owner)
					},
					(error) => {
						if (error instanceof NotFoundError) {
							set.status = 404
							return { error_message: error.message }
						}
						return handleAbortOrUnexpected(error, "retrieve", set)
					}
				)
			},
			{ params: GetOwnerParamsSchema }
		)
}

export type OwnerRoutes = ReturnType<typeof createOwnerRoutes>
