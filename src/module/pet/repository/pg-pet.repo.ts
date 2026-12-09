import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { ConflictError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { Pet, PetColumnChanges, PetDbSnapshot, PetReproductiveStatus, PetSex, PetStatus, PetTemperament, PetUpdatePlan } from "src/module/pet/domain/pet.domain"
import type { PetRepository, SpeciesAndBreedCheck } from "src/module/pet/domain/pet.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

// Intentionally omit `pets_code_key` (app-generated `pets.code` inline UNIQUE) so collisions surface as 500 UnexpectedError per ADR-0005.
const PET_CONFLICT_MESSAGES: Record<string, string> = {
	uq_pets_microchip_number: "An active pet with this microchip_number already exists.",
}

const PET_SEXES = new Set<string>(["MALE", "FEMALE", "UNKNOWN"])
const PET_REPRODUCTIVE_STATUSES = new Set<string>(["NEUTERED", "INTACT", "UNKNOWN"])
const PET_TEMPERAMENTS = new Set<string>(["DOCILE", "NERVOUS", "AGGRESSIVE", "NEEDS_MUZZLE"])
const PET_STATUSES = new Set<string>(["ACTIVE", "INACTIVE", "LOST", "TRANSFERRED", "DECEASED"])

function mapUnexpectedPgError(error: unknown): UnexpectedError {
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

function mapPetWriteError(error: unknown): ConflictError | UnexpectedError {
	const mapped = mapPgError(error)
	if (mapped instanceof ConflictError && mapped.constraint !== null) {
		const message = PET_CONFLICT_MESSAGES[mapped.constraint]
		if (message !== undefined) {
			return new ConflictError(message, mapped.constraint)
		}
		return new UnexpectedError(mapped.message, error)
	}
	return mapUnexpectedPgError(error)
}

function buildPetProfileUpdateSet(columns: PetColumnChanges) {
	return {
		...(columns.ownerId !== undefined ? { owner_id: columns.ownerId } : {}),
		...(columns.name !== undefined ? { name: columns.name } : {}),
		...(columns.speciesId !== undefined ? { species_id: columns.speciesId } : {}),
		...(columns.breedId !== undefined ? { breed_id: columns.breedId } : {}),
		...(columns.sex !== undefined ? { sex: columns.sex } : {}),
		...(columns.reproductiveStatus !== undefined ? { reproductive_status: columns.reproductiveStatus } : {}),
		...(columns.dateOfBirth !== undefined ? { date_of_birth: columns.dateOfBirth } : {}),
		...(columns.isEstimatedDateOfBirth !== undefined ? { is_estimated_date_of_birth: columns.isEstimatedDateOfBirth } : {}),
		...(columns.color !== undefined ? { color: columns.color } : {}),
		...(columns.temperament !== undefined ? { temperament: columns.temperament } : {}),
		...(columns.microchipNumber !== undefined ? { microchip_number: columns.microchipNumber } : {}),
		updated_at: sql<Date>`NOW()`,
	}
}

export class PgPetRepository implements PetRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async lockActiveOwnerForKeyShare(_ctx: RequestContext, ownerId: number): Promise<Result<boolean, UnexpectedError>> {
		const query = this.tx.selectFrom("owners").select("id").where("id", "=", String(ownerId)).where("deleted_at", "is", null).forKeyShare().executeTakeFirst()

		const res = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(res.value !== undefined)
	}

	async verifySpeciesAndBreed(_ctx: RequestContext, speciesId: number, breedId: number | null): Promise<Result<SpeciesAndBreedCheck, UnexpectedError>> {
		const speciesQuery = this.tx.selectFrom("pet_species").select("id").where("id", "=", String(speciesId)).executeTakeFirst()
		const speciesRes = await ResultAsync.fromPromise(speciesQuery, mapUnexpectedPgError)
		if (speciesRes.isErr()) {
			return err(speciesRes.error)
		}
		if (speciesRes.value === undefined) {
			return ok({ speciesExists: false, breedMatchesSpecies: false })
		}
		if (breedId === null) {
			return ok({ speciesExists: true, breedMatchesSpecies: true })
		}

		const breedQuery = this.tx.selectFrom("pet_breeds").select("id").where("id", "=", String(breedId)).where("species_id", "=", String(speciesId)).executeTakeFirst()
		const breedRes = await ResultAsync.fromPromise(breedQuery, mapUnexpectedPgError)
		if (breedRes.isErr()) {
			return err(breedRes.error)
		}
		return ok({ speciesExists: true, breedMatchesSpecies: breedRes.value !== undefined })
	}

	async create(_ctx: RequestContext, pet: Pet, petCode: string): Promise<Result<number, ConflictError | UnexpectedError>> {
		const insertPet = this.tx
			.insertInto("pets")
			.values({
				code: petCode,
				owner_id: pet.ownerId,
				name: pet.name,
				species_id: pet.speciesId,
				breed_id: pet.breedId,
				sex: pet.sex,
				reproductive_status: pet.reproductiveStatus,
				date_of_birth: pet.dateOfBirth,
				is_estimated_date_of_birth: pet.isEstimatedDateOfBirth,
				color: pet.color,
				temperament: pet.temperament,
				initial_allergy_history: pet.initialAllergyHistory,
				initial_medical_history: pet.initialMedicalHistory,
				microchip_number: pet.microchipNumber,
				status: pet.status,
			})
			.returning(["id", "created_at"])
			.executeTakeFirstOrThrow()

		const petRes = await ResultAsync.fromPromise(insertPet, mapPetWriteError)
		if (petRes.isErr()) {
			return err(petRes.error)
		}

		const parsedPetId = parseSafePositiveInt8(petRes.value.id, "pets.id")
		if (parsedPetId.isErr()) {
			return err(parsedPetId.error)
		}

		if (pet.registrationWeightKg !== null) {
			const insertWeight = this.tx
				.insertInto("pet_weights")
				.values({
					pet_id: parsedPetId.value,
					weight_kg: pet.registrationWeightKg,
					measured_at: petRes.value.created_at,
				})
				.execute()
			const weightRes = await ResultAsync.fromPromise(insertWeight, mapUnexpectedPgError)
			if (weightRes.isErr()) {
				return err(weightRes.error)
			}
		}

		return ok(parsedPetId.value)
	}

	async findActiveForUpdate(_ctx: RequestContext, petId: number): Promise<Result<PetDbSnapshot | null, UnexpectedError>> {
		const query = this.tx
			.selectFrom("pets")
			.select([
				"id",
				"code",
				"owner_id",
				"name",
				"species_id",
				"breed_id",
				"sex",
				"reproductive_status",
				"date_of_birth",
				"is_estimated_date_of_birth",
				"color",
				"temperament",
				"initial_allergy_history",
				"initial_medical_history",
				"microchip_number",
				"status",
			])
			.where("id", "=", String(petId))
			.where("deleted_at", "is", null)
			.forUpdate()
			.executeTakeFirst()

		const res = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (res.isErr()) {
			return err(res.error)
		}
		const row = res.value
		if (row === undefined) {
			return ok(null)
		}

		const parsedId = parseSafePositiveInt8(row.id, "pets.id")
		if (parsedId.isErr()) {
			return err(parsedId.error)
		}
		const parsedOwnerId = parseSafePositiveInt8(row.owner_id, "pets.owner_id")
		if (parsedOwnerId.isErr()) {
			return err(parsedOwnerId.error)
		}
		const parsedSpeciesId = parseSafePositiveInt8(row.species_id, "pets.species_id")
		if (parsedSpeciesId.isErr()) {
			return err(parsedSpeciesId.error)
		}

		let parsedBreedId: number | null = null
		if (row.breed_id !== null) {
			const breedIdRes = parseSafePositiveInt8(row.breed_id, "pets.breed_id")
			if (breedIdRes.isErr()) {
				return err(breedIdRes.error)
			}
			parsedBreedId = breedIdRes.value
		}

		if (!PET_SEXES.has(row.sex)) {
			return err(new UnexpectedError(`Unexpected pets.sex: ${row.sex}`, row.sex))
		}
		if (!PET_REPRODUCTIVE_STATUSES.has(row.reproductive_status)) {
			return err(new UnexpectedError(`Unexpected pets.reproductive_status: ${row.reproductive_status}`, row.reproductive_status))
		}
		if (!PET_TEMPERAMENTS.has(row.temperament)) {
			return err(new UnexpectedError(`Unexpected pets.temperament: ${row.temperament}`, row.temperament))
		}
		if (!PET_STATUSES.has(row.status)) {
			return err(new UnexpectedError(`Unexpected pets.status: ${row.status}`, row.status))
		}

		return ok({
			id: parsedId.value,
			code: row.code,
			ownerId: parsedOwnerId.value,
			name: row.name,
			speciesId: parsedSpeciesId.value,
			breedId: parsedBreedId,
			sex: row.sex as PetSex,
			reproductiveStatus: row.reproductive_status as PetReproductiveStatus,
			dateOfBirth: row.date_of_birth === null ? null : row.date_of_birth.toISOString().slice(0, 10),
			isEstimatedDateOfBirth: row.is_estimated_date_of_birth,
			color: row.color,
			temperament: row.temperament as PetTemperament,
			initialAllergyHistory: row.initial_allergy_history,
			initialMedicalHistory: row.initial_medical_history,
			microchipNumber: row.microchip_number,
			status: row.status as PetStatus,
		})
	}

	async applyProfileUpdate(_ctx: RequestContext, petId: number, plan: PetUpdatePlan): Promise<Result<void, ConflictError | UnexpectedError>> {
		if (!plan.hasChanges) {
			return ok(undefined)
		}

		const query = this.tx.updateTable("pets").set(buildPetProfileUpdateSet(plan.columns)).where("id", "=", String(petId)).where("deleted_at", "is", null).execute()

		const res = await ResultAsync.fromPromise(query, mapPetWriteError)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(undefined)
	}

	async applyStatusUpdate(_ctx: RequestContext, petId: number, status: PetStatus): Promise<Result<void, UnexpectedError>> {
		const query = this.tx
			.updateTable("pets")
			.set({
				status: status,
				updated_at: sql<Date>`NOW()`,
			})
			.where("id", "=", String(petId))
			.where("deleted_at", "is", null)
			.execute()

		const res = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(undefined)
	}

	async softDeleteActive(_ctx: RequestContext, petId: number): Promise<Result<boolean, UnexpectedError>> {
		const idText = String(petId)
		const lockQuery = this.tx.selectFrom("pets").select("id").where("id", "=", idText).where("deleted_at", "is", null).forUpdate().executeTakeFirst()
		const lockRes = await ResultAsync.fromPromise(lockQuery, mapUnexpectedPgError)
		if (lockRes.isErr()) {
			return err(lockRes.error)
		}
		if (lockRes.value === undefined) {
			return ok(false)
		}

		const deleteWeightsQuery = this.tx.deleteFrom("pet_weights").where("pet_id", "=", idText).execute()
		const deleteWeightsRes = await ResultAsync.fromPromise(deleteWeightsQuery, mapUnexpectedPgError)
		if (deleteWeightsRes.isErr()) {
			return err(deleteWeightsRes.error)
		}

		const softDeleteQuery = this.tx
			.updateTable("pets")
			.set({
				deleted_at: sql<Date>`NOW()`,
				updated_at: sql<Date>`NOW()`,
			})
			.where("id", "=", idText)
			.where("deleted_at", "is", null)
			.execute()
		const softDeleteRes = await ResultAsync.fromPromise(softDeleteQuery, mapUnexpectedPgError)
		if (softDeleteRes.isErr()) {
			return err(softDeleteRes.error)
		}

		return ok(true)
	}
}
