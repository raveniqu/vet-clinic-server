import type { Transaction } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetWeight } from "src/module/pet/domain/pet-weight.domain"
import type { PetWeightRepository } from "src/module/pet/domain/pet-weight.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

function mapUnexpectedPgError(error: unknown): UnexpectedError {
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

export class PgPetWeightRepository implements PetWeightRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async lockActivePetForKeyShare(_ctx: RequestContext, petId: number): Promise<Result<boolean, UnexpectedError>> {
		const idText = String(petId)
		const query = this.tx.selectFrom("pets").select("id").where("id", "=", idText).where("deleted_at", "is", null).forKeyShare().executeTakeFirst()

		const result = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(result.value !== undefined)
	}

	async insert(_ctx: RequestContext, weight: PetWeight): Promise<Result<number, UnexpectedError>> {
		const values =
			weight.measuredAt !== null
				? {
						pet_id: String(weight.petId),
						weight_kg: weight.weightKg,
						measured_at: weight.measuredAt,
					}
				: {
						pet_id: String(weight.petId),
						weight_kg: weight.weightKg,
					}

		const query = this.tx.insertInto("pet_weights").values(values).returning("id").executeTakeFirstOrThrow()

		const result = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (result.isErr()) {
			return err(result.error)
		}

		return parseSafePositiveInt8(result.value.id, "pet_weights.id")
	}
}
