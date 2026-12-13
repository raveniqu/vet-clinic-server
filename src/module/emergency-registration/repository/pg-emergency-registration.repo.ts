import type { Transaction } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { ConflictError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { EmergencyRegistration } from "src/module/emergency-registration/domain/emergency-registration.domain"
import type { EmergencyRegistrationRepository } from "src/module/emergency-registration/domain/emergency-registration.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

const EMERGENCY_OWNER_CONFLICT_MESSAGES: Record<string, string> = {
	uniq_owners_phone_no_live: "An active owner with this phone_no already exists.",
}

function mapUnexpectedPgError(error: unknown): UnexpectedError {
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

function mapOwnerInsertError(error: unknown): ConflictError | UnexpectedError {
	const mapped = mapPgError(error)
	if (mapped instanceof ConflictError && mapped.constraint !== null) {
		const message = EMERGENCY_OWNER_CONFLICT_MESSAGES[mapped.constraint]
		if (message !== undefined) {
			return new ConflictError(message, mapped.constraint)
		}
		return new UnexpectedError(mapped.message, error)
	}
	return mapUnexpectedPgError(error)
}

export class PgEmergencyRegistrationRepository implements EmergencyRegistrationRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async speciesExists(_ctx: RequestContext, speciesId: number): Promise<Result<boolean, UnexpectedError>> {
		const query = this.tx.selectFrom("pet_species").select("id").where("id", "=", String(speciesId)).limit(1).executeTakeFirst()

		const res = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (res.isErr()) {
			return err(res.error)
		}

		return ok(res.value !== undefined)
	}

	async createOwner(_ctx: RequestContext, registration: EmergencyRegistration, ownerCode: string): Promise<Result<number, ConflictError | UnexpectedError>> {
		const insertQuery = this.tx
			.insertInto("owners")
			.values({
				code: ownerCode,
				type: registration.ownerType,
				prefix: registration.prefix,
				first_name: registration.firstName,
				last_name: null,
				tax_id: null,
				tax_id_hash: null,
				date_of_birth: null,
				gender: null,
				phone_no: registration.phoneNo,
				email: null,
				line_id: null,
				acquisition_channel: registration.acquisitionChannel,
			})
			.returning("id")
			.executeTakeFirstOrThrow()

		const rowResult = await ResultAsync.fromPromise(insertQuery, mapOwnerInsertError)
		if (rowResult.isErr()) {
			return err(rowResult.error)
		}

		return parseSafePositiveInt8(rowResult.value.id, "owners.id")
	}

	async createPet(_ctx: RequestContext, ownerId: number, registration: EmergencyRegistration, petCode: string): Promise<Result<number, UnexpectedError>> {
		const insertQuery = this.tx
			.insertInto("pets")
			.values({
				owner_id: String(ownerId),
				code: petCode,
				name: registration.petName,
				species_id: String(registration.petSpeciesId),
				breed_id: null,
				sex: registration.petSex,
				reproductive_status: registration.petReproductiveStatus,
				date_of_birth: null,
				is_estimated_date_of_birth: registration.isEstimatedDateOfBirth,
				color: null,
				temperament: registration.petTemperament,
				initial_allergy_history: null,
				initial_medical_history: null,
				microchip_number: null,
				status: registration.petStatus,
			})
			.returning("id")
			.executeTakeFirstOrThrow()

		const rowResult = await ResultAsync.fromPromise(insertQuery, mapUnexpectedPgError)
		if (rowResult.isErr()) {
			return err(rowResult.error)
		}

		return parseSafePositiveInt8(rowResult.value.id, "pets.id")
	}
}
