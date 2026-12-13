import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { type Result, err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import {
	type GetOwnerResponse,
	type ListOwnerItem,
	type ListOwnersQuery,
	ListOwnersQuerySchema,
	type ListOwnersResponse,
	OwnerIdParamsSchema,
	type RegisterOwnerBody,
	RegisterOwnerBodySchema,
	type RegisterOwnerResponse,
	UpdateOwnerBodySchema,
} from "./contracts"
import type { DeleteOwnerUseCase } from "./use-case/command/delete-owner/delete-owner.service"
import type { RegisterOwnerRequest, RegisterOwnerUseCase } from "./use-case/command/register-owner/register-owner.service"
import type { UpdateOwnerUseCase } from "./use-case/command/update-owner/update-owner.service"
import type { GetOwnerByIdResult, GetOwnerByIdUseCase } from "./use-case/query/get-owner-by-id/get-owner-by-id.service"
import type { ListOwnersRequest, ListOwnersResult, ListOwnersUseCase } from "./use-case/query/list-owners/list-owners.service"
import type { OwnerListItemRecord, OwnerProfileAddressRecord, OwnerProfileConsentsRecord } from "./use-case/query/owner-read.repo"

type OwnerRoutesDeps = {
	readonly registerOwnerService: RegisterOwnerUseCase
	readonly updateOwnerService: UpdateOwnerUseCase
	readonly deleteOwnerService: DeleteOwnerUseCase
	readonly getOwnerByIdService: GetOwnerByIdUseCase
	readonly listOwnersService: ListOwnersUseCase
}

const CANONICAL_POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/
const RFC3339_DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/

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

function parseRfc3339DateTime(raw: string): Date | null {
	const match = RFC3339_DATETIME_PATTERN.exec(raw)
	if (match === null) {
		return null
	}

	const year = Number(match[1])
	const month = Number(match[2])
	const day = Number(match[3])
	const hour = Number(match[4])
	const minute = Number(match[5])
	const second = Number(match[6])

	if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
		return null
	}

	const calendarCheck = new Date(Date.UTC(year, month - 1, day))
	if (calendarCheck.getUTCFullYear() !== year || calendarCheck.getUTCMonth() !== month - 1 || calendarCheck.getUTCDate() !== day) {
		return null
	}

	if (match[7] !== undefined) {
		const offsetHour = Number(match[8])
		const offsetMinute = Number(match[9])
		if (offsetHour > 23 || offsetMinute > 59) {
			return null
		}
	}

	const parsed = new Date(raw)
	return Number.isNaN(parsed.getTime()) ? null : parsed
}

function parseListOwnersQuery(query: ListOwnersQuery): Result<ListOwnersRequest, string> {
	let page = 1
	if (query.page !== undefined) {
		const parsedPage = parseCanonicalPositiveInt(query.page)
		if (parsedPage === null) {
			return err("Invalid query parameter: 'page' must be an integer >= 1.")
		}
		page = parsedPage
	}

	let limit = 20
	if (query.limit !== undefined) {
		const parsedLimit = parseCanonicalPositiveInt(query.limit)
		if (parsedLimit === null || parsedLimit > 100) {
			return err("Invalid query parameter: 'limit' must be between 1 and 100.")
		}
		limit = parsedLimit
	}

	let createdFrom: Date | null = null
	if (query.created_from !== undefined) {
		const parsedFrom = parseRfc3339DateTime(query.created_from)
		if (parsedFrom === null) {
			return err("Invalid query parameter: 'created_from' must be a valid ISO 8601 date-time.")
		}
		createdFrom = parsedFrom
	}

	let createdTo: Date | null = null
	if (query.created_to !== undefined) {
		const parsedTo = parseRfc3339DateTime(query.created_to)
		if (parsedTo === null) {
			return err("Invalid query parameter: 'created_to' must be a valid ISO 8601 date-time.")
		}
		createdTo = parsedTo
	}

	if (createdFrom !== null && createdTo !== null && createdFrom.getTime() > createdTo.getTime()) {
		return err("Invalid query parameter: 'created_from' must be less than or equal to 'created_to'.")
	}

	const trimmedSearch = query.search === undefined ? "" : query.search.trim()

	return ok({
		page: page,
		limit: limit,
		search: trimmedSearch.length === 0 ? null : trimmedSearch,
		type: query.type ?? null,
		acquisitionChannel: query.acquisition_channel ?? null,
		createdFrom: createdFrom,
		createdTo: createdTo,
		sort: query.sort ?? "created_at:desc",
	})
}

function toConsentsResponse(consents: OwnerProfileConsentsRecord) {
	return {
		privacy_policy: consents.privacyPolicy,
		appointment: consents.appointment,
	}
}

function toListOwnerItemResponse(item: OwnerListItemRecord): ListOwnerItem {
	const common = {
		id: item.id,
		owner_code: item.ownerCode,
		first_name: item.firstName,
		phone_no: item.phoneNo,
		line_id: item.lineId,
		email: item.email,
		acquisition_channel: item.acquisitionChannel,
		created_at: item.createdAt,
		address:
			item.address === null
				? null
				: {
						id: item.address.id,
						address_line: item.address.addressLine,
						subdistrict: item.address.subdistrict,
						district: item.address.district,
						province: item.address.province,
						postal_code: item.address.postalCode,
					},
		consents: toConsentsResponse(item.consents),
		pet_count: item.petCount,
	}

	if (item.type === "INDIVIDUAL") {
		return {
			...common,
			type: "INDIVIDUAL",
			prefix: item.prefix,
			last_name: item.lastName,
			tax_id: item.taxId,
		}
	}

	return {
		...common,
		type: "JURISTIC",
		prefix: item.prefix,
		last_name: null,
		tax_id: item.taxId,
	}
}

function toListOwnersResponse(result: ListOwnersResult): ListOwnersResponse {
	return {
		page: result.page,
		limit: result.limit,
		total_items: result.totalItems,
		total_pages: result.totalPages,
		has_next: result.hasNext,
		has_prev: result.hasPrev,
		data: result.items.map(toListOwnerItemResponse),
	}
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
		phone_no: owner.phoneNo,
		email: owner.email,
		line_id: owner.lineId,
		acquisition_channel: owner.acquisitionChannel,
		addresses: {
			residential: toAddressResponse(owner.addresses.residential),
			billing: toAddressResponse(owner.addresses.billing),
		},
		consents: toConsentsResponse(owner.consents),
		created_at: owner.createdAt,
		updated_at: owner.updatedAt,
	}

	if (owner.type === "INDIVIDUAL") {
		return {
			...common,
			type: "INDIVIDUAL",
			prefix: owner.prefix,
			last_name: owner.lastName,
			tax_id: owner.taxId,
			date_of_birth: owner.dateOfBirth,
			gender: owner.gender,
		}
	}

	return {
		...common,
		type: "JURISTIC",
		prefix: owner.prefix,
		last_name: null,
		tax_id: owner.taxId,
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
			appointment: body.consents.appointment,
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

type OwnerRouteAction = "register" | "update" | "retrieve" | "list" | "delete"

const ACTION_LOG_MESSAGES: Record<OwnerRouteAction, { readonly abort: string; readonly fail: string }> = {
	register: { abort: "Owner registration aborted by client", fail: "Failed to register owner: {reason}" },
	update: { abort: "Owner update aborted by client", fail: "Failed to update owner: {reason}" },
	retrieve: { abort: "Owner retrieval aborted by client", fail: "Failed to retrieve owner: {reason}" },
	list: { abort: "Owner listing aborted by client", fail: "Failed to list owners: {reason}" },
	delete: { abort: "Owner deletion aborted by client", fail: "Failed to delete owner: {reason}" },
}

function handleAbortOrUnexpected(error: { readonly code: string; readonly message: string }, action: OwnerRouteAction, set: { status?: number | string }): ErrorResponseBody {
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
			"/api/v1/owners",
			async ({ query, set, ctx }): Promise<ListOwnersResponse | ErrorResponseBody> => {
				const parsedQuery = parseListOwnersQuery(query)
				if (parsedQuery.isErr()) {
					set.status = 400
					return { error_message: parsedQuery.error }
				}

				const result = await deps.listOwnersService.execute(ctx, parsedQuery.value)

				return result.match<ListOwnersResponse | ErrorResponseBody>(
					(listResult) => {
						set.status = 200
						return toListOwnersResponse(listResult)
					},
					(error) => handleAbortOrUnexpected(error, "list", set)
				)
			},
			{ query: ListOwnersQuerySchema }
		)
		.get(
			"/api/v1/owners/:id",
			async ({ params, set, ctx }): Promise<GetOwnerResponse | ErrorResponseBody> => {
				const ownerId = parseCanonicalPositiveInt(params.id)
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
			{ params: OwnerIdParamsSchema }
		)
		.put(
			"/api/v1/owners/:id",
			async ({ params, body, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const ownerId = parseCanonicalPositiveInt(params.id)
				if (ownerId === null) {
					set.status = 400
					return { error_message: "Invalid owner id." }
				}

				const result = await deps.updateOwnerService.execute(ctx, {
					...toRegisterOwnerRequest(body),
					ownerId: ownerId,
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
						if (error instanceof ConflictError) {
							set.status = 409
							return { error_message: error.message }
						}
						return handleAbortOrUnexpected(error, "update", set)
					}
				)
			},
			{ params: OwnerIdParamsSchema, body: UpdateOwnerBodySchema }
		)
		.delete(
			"/api/v1/owners/:id",
			async ({ params, set, ctx }): Promise<ErrorResponseBody | undefined> => {
				const ownerId = parseCanonicalPositiveInt(params.id)
				if (ownerId === null) {
					set.status = 400
					return { error_message: "Invalid owner id." }
				}

				const result = await deps.deleteOwnerService.execute(ctx, { ownerId: ownerId })

				return result.match<ErrorResponseBody | undefined>(
					() => {
						set.status = 204
						return undefined
					},
					(error) => {
						if (error instanceof ConflictError) {
							set.status = 409
							return { error_message: error.message }
						}
						return handleAbortOrUnexpected(error, "delete", set)
					}
				)
			},
			{ params: OwnerIdParamsSchema }
		)
}

export type OwnerRoutes = ReturnType<typeof createOwnerRoutes>
