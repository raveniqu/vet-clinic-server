import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { ConflictError, NotFoundError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetBreed, PetSpecies } from "src/module/pet/domain/pet-species.domain"
import type { PetSpeciesRepository } from "src/module/pet/domain/pet-species.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

type PgCodeLike = {
	readonly code?: unknown
}

function isPgForeignKeyViolation(error: unknown): boolean {
	if (typeof error === "object" && error !== null) {
		return (error as PgCodeLike).code === "23503"
	}
	return false
}

export class PgPetSpeciesRepository implements PetSpeciesRepository {
	private readonly db: Kysely<DB>

	constructor(db: Kysely<DB>) {
		this.db = db
	}

	async createSpecies(_ctx: RequestContext, species: PetSpecies): Promise<Result<number, ConflictError | UnexpectedError>> {
		const res = await ResultAsync.fromPromise(
			this.db
				.insertInto("pet_species")
				.values({
					code: species.code,
					group: species.group,
					is_custom: species.isCustom,
				})
				.returning("id")
				.executeTakeFirstOrThrow(),
			(error) => {
				const mapped = mapPgError(error)
				if (mapped instanceof ConflictError) {
					return new ConflictError("Pet species code already exists.", mapped.constraint)
				}
				return mapped
			}
		)

		if (res.isErr()) {
			return err(res.error)
		}

		const idResult = parseSafePositiveInt8(res.value.id, "pet_species.id")
		if (idResult.isErr()) {
			return err(idResult.error)
		}

		return ok(idResult.value)
	}

	async speciesExists(_ctx: RequestContext, speciesId: number): Promise<Result<boolean, UnexpectedError>> {
		const res = await ResultAsync.fromPromise(this.db.selectFrom("pet_species").select("id").where("id", "=", String(speciesId)).executeTakeFirst(), (error) => {
			const mapped = mapPgError(error)
			return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
		})

		if (res.isErr()) {
			return err(res.error)
		}

		return ok(res.value !== undefined)
	}

	async createBreed(_ctx: RequestContext, breed: PetBreed): Promise<Result<number, ConflictError | NotFoundError | UnexpectedError>> {
		const res = await ResultAsync.fromPromise(
			this.db
				.insertInto("pet_breeds")
				.values({
					species_id: String(breed.speciesId),
					code: breed.code,
					is_custom: breed.isCustom,
				})
				.returning("id")
				.executeTakeFirstOrThrow(),
			(error) => {
				if (isPgForeignKeyViolation(error)) {
					return new NotFoundError("Pet species not found.")
				}
				const mapped = mapPgError(error)
				if (mapped instanceof ConflictError) {
					return new ConflictError("Pet breed code already exists for this species.", mapped.constraint)
				}
				return mapped
			}
		)

		if (res.isErr()) {
			return err(res.error)
		}

		const idResult = parseSafePositiveInt8(res.value.id, "pet_breeds.id")
		if (idResult.isErr()) {
			return err(idResult.error)
		}

		return ok(idResult.value)
	}
}
