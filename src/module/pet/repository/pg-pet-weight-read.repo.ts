import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetWeightItemRecord, PetWeightReadRepository } from "src/module/pet/use-case/query/pet-weight-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

function mapReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

export class PgPetWeightReadRepository implements PetWeightReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async listByPetId(ctx: RequestContext, petId: number): Promise<Result<readonly PetWeightItemRecord[] | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const idText = String(petId)
		const mapError = (error: unknown) => mapReadError(error, ctx.signal)

		const petQuery = this.roDb.selectFrom("pets").select("id").where("id", "=", idText).where("deleted_at", "is", null).executeTakeFirst({ signal: ctx.signal })

		const petResult = await ResultAsync.fromPromise(petQuery, mapError)
		if (petResult.isErr()) {
			return err(petResult.error)
		}

		if (petResult.value === undefined) {
			return ok(null)
		}

		const weightsQuery = this.roDb
			.selectFrom("pet_weights")
			.select(["id", "weight_kg", "measured_at", "created_at"])
			.where("pet_id", "=", idText)
			.orderBy("measured_at", "desc")
			.orderBy("id", "desc")
			.execute({ signal: ctx.signal })

		const weightsResult = await ResultAsync.fromPromise(weightsQuery, mapError)
		if (weightsResult.isErr()) {
			return err(weightsResult.error)
		}

		const items: PetWeightItemRecord[] = []
		for (const row of weightsResult.value) {
			const idResult = parseSafePositiveInt8(row.id, "pet_weights.id")
			if (idResult.isErr()) {
				return err(idResult.error)
			}

			const weightKg = Number(row.weight_kg)
			if (!Number.isFinite(weightKg)) {
				return err(new UnexpectedError("Invalid numeric value for pet_weights.weight_kg", row.weight_kg))
			}

			items.push({
				id: idResult.value,
				weightKg: weightKg,
				measuredAt: row.measured_at.toISOString(),
				createdAt: row.created_at.toISOString(),
			})
		}

		return ok(items)
	}
}
