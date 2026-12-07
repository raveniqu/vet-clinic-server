import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"
import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError } from "src/core/errors"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import {
	type GetPetByIdResponse,
	type GetPetStatisticsResponse,
	type ListPetsQuery,
	ListPetsQuerySchema,
	type ListPetsResponse,
	PetIdParamsSchema,
} from "../contracts/pet-read.contracts"
import type { GetPetByIdResult, GetPetByIdUseCase } from "../use-case/query/get-pet-by-id/get-pet-by-id.service"
import type { GetPetStatisticsUseCase } from "../use-case/query/get-pet-statistics/get-pet-statistics.service"
import type { ListPetsRequest, ListPetsResult, ListPetsUseCase } from "../use-case/query/list-pets/list-pets.service"
import type { PetListItemRecord } from "../use-case/query/pet-read.repo"

export type PetReadRoutesDeps = {
	readonly listPetsService: ListPetsUseCase
	readonly getPetStatisticsService: GetPetStatisticsUseCase
	readonly getPetByIdService: GetPetByIdUseCase
}

const CANONICAL_POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/
const logger = getLogger(["app", "pet"])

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

function parseListPetsQuery(query: ListPetsQuery): Result<ListPetsRequest, string> {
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

	let ownerId: number | null = null
	if (query.owner_id !== undefined) {
		const parsedOwnerId = parseCanonicalPositiveInt(query.owner_id)
		if (parsedOwnerId === null) {
			return err("Invalid query parameter: 'owner_id' must be a positive integer.")
		}
		ownerId = parsedOwnerId
	}

	const trimmedSearch = query.search === undefined ? "" : query.search.trim()

	return ok({
		page: page,
		limit: limit,
		search: trimmedSearch.length === 0 ? null : trimmedSearch,
		ownerId: ownerId,
		sort: query.sort ?? "id:desc",
	})
}

function toListPetItem(item: PetListItemRecord): ListPetsResponse["data"][number] {
	return {
		id: item.id,
		pet_name: item.petName,
		pet_code: item.petCode,
		species_code: item.speciesCode,
		breed_code: item.breedCode,
		date_of_birth: item.dateOfBirth,
		is_estimated_date_of_birth: item.isEstimatedDateOfBirth,
		latest_weight_kg: item.latestWeightKg,
		reproductive_status: item.reproductiveStatus,
		status: item.status,
		created_at: item.createdAt,
		owner: {
			id: item.owner.id,
			prefix: item.owner.prefix,
			first_name: item.owner.firstName,
			last_name: item.owner.lastName,
			phone_no: item.owner.phoneNo,
		},
	}
}

function toListPetsResponse(result: ListPetsResult): ListPetsResponse {
	return {
		page: result.page,
		limit: result.limit,
		total_items: result.totalItems,
		total_pages: result.totalPages,
		has_next: result.hasNext,
		has_prev: result.hasPrev,
		data: result.items.map(toListPetItem),
	}
}

function toGetPetByIdResponse(pet: GetPetByIdResult): GetPetByIdResponse {
	return {
		id: pet.id,
		pet_name: pet.petName,
		pet_code: pet.petCode,
		species_id: pet.speciesId,
		species_code: pet.speciesCode,
		species_group: pet.speciesGroup,
		breed_id: pet.breedId,
		breed_code: pet.breedCode,
		sex: pet.sex,
		date_of_birth: pet.dateOfBirth,
		is_estimated_date_of_birth: pet.isEstimatedDateOfBirth,
		reproductive_status: pet.reproductiveStatus,
		color: pet.color,
		temperament: pet.temperament,
		status: pet.status,
		microchip_number: pet.microchipNumber,
		initial_allergy_history: pet.initialAllergyHistory,
		initial_medical_history: pet.initialMedicalHistory,
		registration_weight_kg: pet.registrationWeightKg,
		latest_weight_kg: pet.latestWeightKg,
		created_at: pet.createdAt,
		updated_at: pet.updatedAt,
		owner: {
			id: pet.owner.id,
			type: pet.owner.type,
			prefix: pet.owner.prefix,
			first_name: pet.owner.firstName,
			last_name: pet.owner.lastName,
			owner_code: pet.owner.ownerCode,
			phone_no: pet.owner.phoneNo,
			line_id: pet.owner.lineId,
			email: pet.owner.email,
			residential_address:
				pet.owner.residentialAddress === null
					? null
					: {
							id: pet.owner.residentialAddress.id,
							address_line: pet.owner.residentialAddress.addressLine,
							subdistrict: pet.owner.residentialAddress.subdistrict,
							district: pet.owner.residentialAddress.district,
							province: pet.owner.residentialAddress.province,
							postal_code: pet.owner.residentialAddress.postalCode,
						},
		},
	}
}

type PetReadRouteAction = "list" | "statistics" | "retrieve"

const ACTION_LOG_MESSAGES: Record<PetReadRouteAction, { readonly abort: string; readonly fail: string }> = {
	list: { abort: "Pet listing aborted by client", fail: "Failed to list pets: {reason}" },
	statistics: { abort: "Pet statistics retrieval aborted by client", fail: "Failed to retrieve pet statistics: {reason}" },
	retrieve: { abort: "Pet retrieval aborted by client", fail: "Failed to retrieve pet: {reason}" },
}

function handleAbortOrUnexpected(error: { readonly code: string; readonly message: string }, action: PetReadRouteAction, set: { status?: number | string }): ErrorResponseBody {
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

export function createPetReadRoutes(deps: PetReadRoutesDeps) {
	return new Elysia({ name: "pet-read-routes", normalize: false })
		.use(newAuthPlugin())
		.get(
			"/api/v1/pets",
			async ({ query, set, ctx }): Promise<ListPetsResponse | ErrorResponseBody> => {
				const parsedQuery = parseListPetsQuery(query)
				if (parsedQuery.isErr()) {
					set.status = 400
					return { error_message: parsedQuery.error }
				}

				const result = await deps.listPetsService.execute(ctx, parsedQuery.value)
				return result.match<ListPetsResponse | ErrorResponseBody>(
					(page) => {
						set.status = 200
						return toListPetsResponse(page)
					},
					(error) => handleAbortOrUnexpected(error, "list", set)
				)
			},
			{
				query: ListPetsQuerySchema,
			}
		)
		.get("/api/v1/pets/statistics", async ({ set, ctx }): Promise<GetPetStatisticsResponse | ErrorResponseBody> => {
			const result = await deps.getPetStatisticsService.execute(ctx)
			return result.match<GetPetStatisticsResponse | ErrorResponseBody>(
				(stats) => {
					set.status = 200
					return {
						total_pets: stats.totalPets,
						total_dogs: stats.totalDogs,
						total_cats: stats.totalCats,
					}
				},
				(error) => handleAbortOrUnexpected(error, "statistics", set)
			)
		})
		.get(
			"/api/v1/pets/:id",
			async ({ params, set, ctx }): Promise<GetPetByIdResponse | ErrorResponseBody> => {
				const petId = parseCanonicalPositiveInt(params.id)
				if (petId === null) {
					set.status = 400
					return { error_message: "Invalid pet id." }
				}

				const result = await deps.getPetByIdService.execute(ctx, { petId: petId })
				return result.match<GetPetByIdResponse | ErrorResponseBody>(
					(pet) => {
						set.status = 200
						return toGetPetByIdResponse(pet)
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
			{
				params: PetIdParamsSchema,
			}
		)
}

export type PetReadRoutes = ReturnType<typeof createPetReadRoutes>
