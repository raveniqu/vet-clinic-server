import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetBreedListItemRecord, PetSpeciesListItemRecord, PetSpeciesReadRepository } from "src/module/pet/use-case/query/pet-species-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

function mapReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

export class PgPetSpeciesReadRepository implements PetSpeciesReadRepository {
	private readonly db: Kysely<DB>

	constructor(db: Kysely<DB>) {
		this.db = db
	}

	async listSpecies(ctx: RequestContext): Promise<Result<readonly PetSpeciesListItemRecord[], RequestAbortedError | UnexpectedError>> {
		const res = await ResultAsync.fromPromise(
			this.db.selectFrom("pet_species").select(["id", "code", "created_at"]).orderBy("is_custom", "asc").orderBy("id", "asc").execute({ signal: ctx.signal }),
			(error) => mapReadError(error, ctx.signal)
		)

		if (res.isErr()) {
			return err(res.error)
		}

		const items: PetSpeciesListItemRecord[] = []
		for (const row of res.value) {
			const idResult = parseSafePositiveInt8(row.id, "pet_species.id")
			if (idResult.isErr()) {
				return err(idResult.error)
			}
			items.push({
				id: idResult.value,
				code: row.code,
				createdAt: row.created_at,
			})
		}

		return ok(items)
	}

	async listBreedsBySpeciesId(ctx: RequestContext, speciesId: number): Promise<Result<readonly PetBreedListItemRecord[] | null, RequestAbortedError | UnexpectedError>> {
		const speciesRes = await ResultAsync.fromPromise(
			this.db.selectFrom("pet_species").select("id").where("id", "=", String(speciesId)).executeTakeFirst({ signal: ctx.signal }),
			(error) => mapReadError(error, ctx.signal)
		)

		if (speciesRes.isErr()) {
			return err(speciesRes.error)
		}

		if (speciesRes.value === undefined) {
			return ok(null)
		}

		const breedsRes = await ResultAsync.fromPromise(
			this.db
				.selectFrom("pet_breeds")
				.select(["id", "code", "created_at"])
				.where("species_id", "=", String(speciesId))
				.orderBy("is_custom", "asc")
				.orderBy("id", "asc")
				.execute({ signal: ctx.signal }),
			(error) => mapReadError(error, ctx.signal)
		)

		if (breedsRes.isErr()) {
			return err(breedsRes.error)
		}

		const items: PetBreedListItemRecord[] = []
		for (const row of breedsRes.value) {
			const idResult = parseSafePositiveInt8(row.id, "pet_breeds.id")
			if (idResult.isErr()) {
				return err(idResult.error)
			}
			items.push({
				id: idResult.value,
				code: row.code,
				createdAt: row.created_at,
			})
		}

		return ok(items)
	}
}
