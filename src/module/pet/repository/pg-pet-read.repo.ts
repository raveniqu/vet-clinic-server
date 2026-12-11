import { type ExpressionBuilder, type ExpressionWrapper, type Kysely, type SqlBool, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type {
	PetDetailRecord,
	PetListFilter,
	PetListItemRecord,
	PetListPageRecord,
	PetOwnerResidentialAddressRecord,
	PetReadRepository,
	PetReproductiveStatus,
	PetSex,
	PetSpeciesGroup,
	PetStatisticsRecord,
	PetStatus,
	PetTemperament,
} from "src/module/pet/use-case/query/pet-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafeNonNegativeInt8, parseSafePositiveInt8 } from "src/shared/db/pg-int8"

const PET_SEXES = new Set<string>(["MALE", "FEMALE", "UNKNOWN"])
const PET_REPRODUCTIVE_STATUSES = new Set<string>(["NEUTERED", "INTACT", "UNKNOWN"])
const PET_TEMPERAMENTS = new Set<string>(["DOCILE", "NERVOUS", "AGGRESSIVE", "NEEDS_MUZZLE"])
const PET_STATUSES = new Set<string>(["ACTIVE", "INACTIVE", "LOST", "TRANSFERRED", "DECEASED"])
const PET_SPECIES_GROUPS = new Set<string>(["CANINE", "FELINE", "EXOTIC"])
const OWNER_TYPES = new Set<string>(["INDIVIDUAL", "JURISTIC"])

const SORT_DIRECTION_MAP = {
	"id:desc": "desc",
	"id:asc": "asc",
} as const

function isPetSex(value: string): value is PetSex {
	return PET_SEXES.has(value)
}

function isPetReproductiveStatus(value: string): value is PetReproductiveStatus {
	return PET_REPRODUCTIVE_STATUSES.has(value)
}

function isPetTemperament(value: string): value is PetTemperament {
	return PET_TEMPERAMENTS.has(value)
}

function isPetStatus(value: string): value is PetStatus {
	return PET_STATUSES.has(value)
}

function isPetSpeciesGroup(value: string): value is PetSpeciesGroup {
	return PET_SPECIES_GROUPS.has(value)
}

function isOwnerType(value: string): value is "INDIVIDUAL" | "JURISTIC" {
	return OWNER_TYPES.has(value)
}

function mapPetReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

function escapeIlikePattern(value: string): string {
	return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")
}

function parseFiniteWeightKg(raw: string, fieldName: string): Result<number, UnexpectedError> {
	const parsed = Number(raw)
	if (!Number.isFinite(parsed)) {
		return err(new UnexpectedError(`Invalid numeric value for ${fieldName}`, raw))
	}
	return ok(parsed)
}

function buildListFilterExpression(eb: ExpressionBuilder<DB, "pets" | "owners">, filter: PetListFilter): ExpressionWrapper<DB, "pets" | "owners", SqlBool> {
	const conditions: ExpressionWrapper<DB, "pets" | "owners", SqlBool>[] = [eb("pets.deleted_at", "is", null)]

	if (filter.ownerId !== null) {
		conditions.push(eb("pets.owner_id", "=", String(filter.ownerId)))
	}

	if (filter.search !== null) {
		const escaped = escapeIlikePattern(filter.search)
		const containsPattern = `%${escaped}%`
		const prefixPattern = `${escaped}%`
		conditions.push(
			eb.or([
				sql<boolean>`pets.name ILIKE ${containsPattern} ESCAPE '\\'`,
				sql<boolean>`pets.code ILIKE ${containsPattern} ESCAPE '\\'`,
				sql<boolean>`owners.phone_no ILIKE ${prefixPattern} ESCAPE '\\'`,
			])
		)
	}

	return eb.and(conditions)
}

export class PgPetReadRepository implements PetReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async listActive(ctx: RequestContext, filter: PetListFilter): Promise<Result<PetListPageRecord, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const mapError = (error: unknown) => mapPetReadError(error, ctx.signal)

		const countQuery = this.roDb
			.selectFrom("pets")
			.innerJoin("owners", "owners.id", "pets.owner_id")
			.select(sql<string>`count(*)`.as("total"))
			.where((eb) => buildListFilterExpression(eb, filter))
			.executeTakeFirst({ signal: ctx.signal })

		const countResult = await ResultAsync.fromPromise(countQuery, mapError)
		if (countResult.isErr()) {
			return err(countResult.error)
		}

		const rawTotal = countResult.value?.total ?? "0"
		const totalItemsResult = parseSafeNonNegativeInt8(rawTotal, "pets.count")
		if (totalItemsResult.isErr()) {
			return err(totalItemsResult.error)
		}

		const totalItems = totalItemsResult.value
		const offset = (filter.page - 1) * filter.limit
		if (totalItems === 0 || offset >= totalItems) {
			return ok({ totalItems: totalItems, items: [] })
		}

		const rowsQuery = this.roDb
			.selectFrom("pets")
			.innerJoin("pet_species", "pet_species.id", "pets.species_id")
			.leftJoin("pet_breeds", "pet_breeds.id", "pets.breed_id")
			.innerJoin("owners", "owners.id", "pets.owner_id")
			.select([
				"pets.id as id",
				"pets.name as pet_name",
				"pets.code as pet_code",
				"pet_species.code as species_code",
				"pet_breeds.code as breed_code",
				"pets.date_of_birth as date_of_birth",
				"pets.is_estimated_date_of_birth as is_estimated_date_of_birth",
				"pets.reproductive_status as reproductive_status",
				"pets.status as status",
				"pets.created_at as created_at",
				"owners.id as owner_id",
				"owners.type as owner_type",
				"owners.prefix as owner_prefix",
				"owners.first_name as owner_first_name",
				"owners.last_name as owner_last_name",
				"owners.phone_no as owner_phone_no",
			])
			.where((eb) => buildListFilterExpression(eb, filter))
			.orderBy("pets.id", SORT_DIRECTION_MAP[filter.sort])
			.limit(filter.limit)
			.offset(offset)
			.execute({ signal: ctx.signal })

		const rowsResult = await ResultAsync.fromPromise(rowsQuery, mapError)
		if (rowsResult.isErr()) {
			return err(rowsResult.error)
		}

		const rows = rowsResult.value
		if (rows.length === 0) {
			return ok({ totalItems: totalItems, items: [] })
		}

		const petIds = rows.map((row) => row.id)
		const weightsQuery = this.roDb
			.selectFrom("pet_weights")
			.select(["pet_id", "weight_kg"])
			.distinctOn("pet_id")
			.where("pet_id", "in", petIds)
			.orderBy("pet_id", "asc")
			.orderBy("measured_at", "desc")
			.orderBy("id", "desc")
			.execute({ signal: ctx.signal })

		const weightsResult = await ResultAsync.fromPromise(weightsQuery, mapError)
		if (weightsResult.isErr()) {
			return err(weightsResult.error)
		}

		const latestWeightByPetId = new Map<string, number>()
		for (const weightRow of weightsResult.value) {
			const parsedWeight = parseFiniteWeightKg(weightRow.weight_kg, "pet_weights.weight_kg")
			if (parsedWeight.isErr()) {
				return err(parsedWeight.error)
			}
			latestWeightByPetId.set(weightRow.pet_id, parsedWeight.value)
		}

		const items: PetListItemRecord[] = []
		for (const row of rows) {
			const parsedPetId = parseSafePositiveInt8(row.id, "pets.id")
			if (parsedPetId.isErr()) {
				return err(parsedPetId.error)
			}

			const parsedOwnerId = parseSafePositiveInt8(row.owner_id, "owners.id")
			if (parsedOwnerId.isErr()) {
				return err(parsedOwnerId.error)
			}

			if (!isPetReproductiveStatus(row.reproductive_status)) {
				return err(new UnexpectedError(`Unexpected pets.reproductive_status: ${row.reproductive_status}`, row.reproductive_status))
			}

			if (!isPetStatus(row.status)) {
				return err(new UnexpectedError(`Unexpected pets.status: ${row.status}`, row.status))
			}

			items.push({
				id: parsedPetId.value,
				petName: row.pet_name,
				petCode: row.pet_code,
				speciesCode: row.species_code,
				breedCode: row.breed_code,
				dateOfBirth: row.date_of_birth === null ? null : row.date_of_birth.toISOString().slice(0, 10),
				isEstimatedDateOfBirth: row.is_estimated_date_of_birth,
				latestWeightKg: latestWeightByPetId.get(row.id) ?? null,
				reproductiveStatus: row.reproductive_status,
				status: row.status,
				createdAt: row.created_at.toISOString(),
				owner: {
					id: parsedOwnerId.value,
					prefix: row.owner_prefix,
					firstName: row.owner_first_name,
					lastName: row.owner_type === "JURISTIC" ? null : row.owner_last_name,
					phoneNo: row.owner_phone_no,
				},
			})
		}

		return ok({ totalItems: totalItems, items: items })
	}

	async getStatistics(ctx: RequestContext): Promise<Result<PetStatisticsRecord, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const mapError = (error: unknown) => mapPetReadError(error, ctx.signal)

		const statsQuery = this.roDb
			.selectFrom("pets")
			.innerJoin("pet_species", "pet_species.id", "pets.species_id")
			.select([
				sql<string>`count(*)`.as("total_pets"),
				sql<string>`count(*) filter (where pet_species."group" = 'CANINE')`.as("total_dogs"),
				sql<string>`count(*) filter (where pet_species."group" = 'FELINE')`.as("total_cats"),
			])
			.where("pets.deleted_at", "is", null)
			.executeTakeFirst({ signal: ctx.signal })

		const statsResult = await ResultAsync.fromPromise(statsQuery, mapError)
		if (statsResult.isErr()) {
			return err(statsResult.error)
		}

		const row = statsResult.value
		const totalPets = parseSafeNonNegativeInt8(row?.total_pets ?? "0", "pets.statistics.total_pets")
		if (totalPets.isErr()) {
			return err(totalPets.error)
		}

		const totalDogs = parseSafeNonNegativeInt8(row?.total_dogs ?? "0", "pets.statistics.total_dogs")
		if (totalDogs.isErr()) {
			return err(totalDogs.error)
		}

		const totalCats = parseSafeNonNegativeInt8(row?.total_cats ?? "0", "pets.statistics.total_cats")
		if (totalCats.isErr()) {
			return err(totalCats.error)
		}

		return ok({
			totalPets: totalPets.value,
			totalDogs: totalDogs.value,
			totalCats: totalCats.value,
		})
	}

	async findActiveById(ctx: RequestContext, petId: number): Promise<Result<PetDetailRecord | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const idText = String(petId)
		const mapError = (error: unknown) => mapPetReadError(error, ctx.signal)

		const petQuery = this.roDb
			.selectFrom("pets")
			.innerJoin("pet_species", "pet_species.id", "pets.species_id")
			.leftJoin("pet_breeds", "pet_breeds.id", "pets.breed_id")
			.innerJoin("owners", "owners.id", "pets.owner_id")
			.select([
				"pets.id as id",
				"pets.name as pet_name",
				"pets.code as pet_code",
				"pets.species_id as species_id",
				"pet_species.code as species_code",
				"pet_species.group as species_group",
				"pets.breed_id as breed_id",
				"pet_breeds.code as breed_code",
				"pets.sex as sex",
				"pets.date_of_birth as date_of_birth",
				"pets.is_estimated_date_of_birth as is_estimated_date_of_birth",
				"pets.reproductive_status as reproductive_status",
				"pets.color as color",
				"pets.temperament as temperament",
				"pets.status as status",
				"pets.microchip_number as microchip_number",
				"pets.initial_allergy_history as initial_allergy_history",
				"pets.initial_medical_history as initial_medical_history",
				"pets.created_at as created_at",
				"pets.updated_at as updated_at",
				"owners.id as owner_id",
				"owners.type as owner_type",
				"owners.prefix as owner_prefix",
				"owners.first_name as owner_first_name",
				"owners.last_name as owner_last_name",
				"owners.code as owner_code",
				"owners.phone_no as owner_phone_no",
				"owners.line_id as owner_line_id",
				"owners.email as owner_email",
			])
			.where("pets.id", "=", idText)
			.where("pets.deleted_at", "is", null)
			.executeTakeFirst({ signal: ctx.signal })

		const petResult = await ResultAsync.fromPromise(petQuery, mapError)
		if (petResult.isErr()) {
			return err(petResult.error)
		}

		const row = petResult.value
		if (row === undefined) {
			return ok(null)
		}

		const parsedPetId = parseSafePositiveInt8(row.id, "pets.id")
		if (parsedPetId.isErr()) {
			return err(parsedPetId.error)
		}

		const parsedSpeciesId = parseSafePositiveInt8(row.species_id, "pets.species_id")
		if (parsedSpeciesId.isErr()) {
			return err(parsedSpeciesId.error)
		}

		let parsedBreedId: number | null = null
		if (row.breed_id !== null) {
			const breedIdResult = parseSafePositiveInt8(row.breed_id, "pets.breed_id")
			if (breedIdResult.isErr()) {
				return err(breedIdResult.error)
			}
			parsedBreedId = breedIdResult.value
		}

		const parsedOwnerId = parseSafePositiveInt8(row.owner_id, "owners.id")
		if (parsedOwnerId.isErr()) {
			return err(parsedOwnerId.error)
		}

		if (!isPetSpeciesGroup(row.species_group)) {
			return err(new UnexpectedError(`Unexpected pet_species.group: ${row.species_group}`, row.species_group))
		}
		if (!isPetSex(row.sex)) {
			return err(new UnexpectedError(`Unexpected pets.sex: ${row.sex}`, row.sex))
		}
		if (!isPetReproductiveStatus(row.reproductive_status)) {
			return err(new UnexpectedError(`Unexpected pets.reproductive_status: ${row.reproductive_status}`, row.reproductive_status))
		}
		if (!isPetTemperament(row.temperament)) {
			return err(new UnexpectedError(`Unexpected pets.temperament: ${row.temperament}`, row.temperament))
		}
		if (!isPetStatus(row.status)) {
			return err(new UnexpectedError(`Unexpected pets.status: ${row.status}`, row.status))
		}
		if (!isOwnerType(row.owner_type)) {
			return err(new UnexpectedError(`Unexpected owners.type: ${row.owner_type}`, row.owner_type))
		}

		const addressQuery = this.roDb
			.selectFrom("owner_addresses")
			.select(["id", "address_line", "subdistrict", "district", "province", "postal_code"])
			.where("owner_id", "=", row.owner_id)
			.where("type", "=", "RESIDENTIAL")
			.where("deleted_at", "is", null)
			.executeTakeFirst({ signal: ctx.signal })

		const addressResult = await ResultAsync.fromPromise(addressQuery, mapError)
		if (addressResult.isErr()) {
			return err(addressResult.error)
		}

		let residentialAddress: PetOwnerResidentialAddressRecord | null = null
		if (addressResult.value !== undefined) {
			const parsedAddressId = parseSafePositiveInt8(addressResult.value.id, "owner_addresses.id")
			if (parsedAddressId.isErr()) {
				return err(parsedAddressId.error)
			}
			residentialAddress = {
				id: parsedAddressId.value,
				addressLine: addressResult.value.address_line,
				subdistrict: addressResult.value.subdistrict,
				district: addressResult.value.district,
				province: addressResult.value.province,
				postalCode: addressResult.value.postal_code,
			}
		}

		const regWeightQuery = this.roDb
			.selectFrom("pet_weights")
			.select(["weight_kg"])
			.where("pet_id", "=", idText)
			.orderBy("id", "asc")
			.limit(1)
			.executeTakeFirst({ signal: ctx.signal })

		const regWeightResult = await ResultAsync.fromPromise(regWeightQuery, mapError)
		if (regWeightResult.isErr()) {
			return err(regWeightResult.error)
		}

		let registrationWeightKg: number | null = null
		if (regWeightResult.value !== undefined) {
			const parsedRegWeight = parseFiniteWeightKg(regWeightResult.value.weight_kg, "pet_weights.registration_weight_kg")
			if (parsedRegWeight.isErr()) {
				return err(parsedRegWeight.error)
			}
			registrationWeightKg = parsedRegWeight.value
		}

		const latestWeightQuery = this.roDb
			.selectFrom("pet_weights")
			.select(["weight_kg"])
			.where("pet_id", "=", idText)
			.orderBy("measured_at", "desc")
			.orderBy("id", "desc")
			.limit(1)
			.executeTakeFirst({ signal: ctx.signal })

		const latestWeightResult = await ResultAsync.fromPromise(latestWeightQuery, mapError)
		if (latestWeightResult.isErr()) {
			return err(latestWeightResult.error)
		}

		let latestWeightKg: number | null = null
		if (latestWeightResult.value !== undefined) {
			const parsedLatestWeight = parseFiniteWeightKg(latestWeightResult.value.weight_kg, "pet_weights.latest_weight_kg")
			if (parsedLatestWeight.isErr()) {
				return err(parsedLatestWeight.error)
			}
			latestWeightKg = parsedLatestWeight.value
		}

		return ok({
			id: parsedPetId.value,
			petName: row.pet_name,
			petCode: row.pet_code,
			speciesId: parsedSpeciesId.value,
			speciesCode: row.species_code,
			speciesGroup: row.species_group,
			breedId: parsedBreedId,
			breedCode: row.breed_code,
			sex: row.sex,
			dateOfBirth: row.date_of_birth === null ? null : row.date_of_birth.toISOString().slice(0, 10),
			isEstimatedDateOfBirth: row.is_estimated_date_of_birth,
			reproductiveStatus: row.reproductive_status,
			color: row.color,
			temperament: row.temperament,
			status: row.status,
			microchipNumber: row.microchip_number,
			initialAllergyHistory: row.initial_allergy_history,
			initialMedicalHistory: row.initial_medical_history,
			registrationWeightKg: registrationWeightKg,
			latestWeightKg: latestWeightKg,
			createdAt: row.created_at.toISOString(),
			updatedAt: row.updated_at.toISOString(),
			owner: {
				id: parsedOwnerId.value,
				type: row.owner_type,
				prefix: row.owner_prefix,
				firstName: row.owner_first_name,
				lastName: row.owner_type === "JURISTIC" ? null : row.owner_last_name,
				ownerCode: row.owner_code,
				phoneNo: row.owner_phone_no,
				lineId: row.owner_line_id,
				email: row.owner_email,
				residentialAddress: residentialAddress,
			},
		})
	}
}
