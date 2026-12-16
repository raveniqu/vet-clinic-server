import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"

import { ConflictError, NotFoundError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { PetBreed, PetSpecies } from "src/module/pet/domain/pet-species.domain"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"
import { PgPetSpeciesReadRepository } from "./pg-pet-species-read.repo"
import { PgPetSpeciesRepository } from "./pg-pet-species.repo"

function makeCtx(): RequestContext {
	return { signal: new AbortController().signal, actor: null }
}

describe("PgPetSpeciesRepository & PgPetSpeciesReadRepository", () => {
	let pg: TestPostgres
	let writeRepo: PgPetSpeciesRepository
	let readRepo: PgPetSpeciesReadRepository

	beforeAll(async () => {
		pg = await startTestPostgres()
		writeRepo = new PgPetSpeciesRepository(pg.db)
		readRepo = new PgPetSpeciesReadRepository(pg.db)
	})

	afterAll(async () => {
		await pg.stop()
	})

	beforeEach(async () => {
		await pg.db.deleteFrom("pet_breeds").execute()
		await pg.db.deleteFrom("pet_species").execute()
	})

	describe("species", () => {
		describe("Happy cases", () => {
			test("lists standard species before custom species sorted by is_custom ASC, id ASC", async () => {
				const customFirst = PetSpecies.registerNew({ code: "Hedgehog" })
				expect(customFirst.isOk()).toBe(true)
				if (customFirst.isErr()) {
					return
				}
				const customId = await writeRepo.createSpecies(makeCtx(), customFirst.value)
				expect(customId.isOk()).toBe(true)

				const stdDog = await pg.db.insertInto("pet_species").values({ code: "DOG", group: "CANINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()
				const stdCat = await pg.db.insertInto("pet_species").values({ code: "CAT", group: "FELINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()

				const listed = await readRepo.listSpecies(makeCtx())
				expect(listed.isOk()).toBe(true)
				if (listed.isOk() && customId.isOk()) {
					expect(listed.value.map((s) => s.code)).toEqual(["DOG", "CAT", "Hedgehog"])
					expect(listed.value.map((s) => s.id)).toEqual([Number(stdDog.id), Number(stdCat.id), customId.value])
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects case-insensitive duplicate species code with ConflictError", async () => {
				const first = PetSpecies.registerNew({ code: "Sugar Glider" })
				const dup = PetSpecies.registerNew({ code: "sugar glider" })
				if (first.isErr() || dup.isErr()) {
					return
				}

				const r1 = await writeRepo.createSpecies(makeCtx(), first.value)
				expect(r1.isOk()).toBe(true)

				const r2 = await writeRepo.createSpecies(makeCtx(), dup.value)
				expect(r2.isErr()).toBe(true)
				if (r2.isErr()) {
					expect(r2.error).toBeInstanceOf(ConflictError)
					if (r2.error instanceof ConflictError) {
						expect(r2.error.constraint).toBe("uq_pet_species_code_lower")
					}
				}
			})

			test("handles concurrent duplicate species creation cleanly", async () => {
				const a = PetSpecies.registerNew({ code: "Ferret" })
				const b = PetSpecies.registerNew({ code: "FERRET" })
				if (a.isErr() || b.isErr()) {
					return
				}

				const [r1, r2] = await Promise.all([writeRepo.createSpecies(makeCtx(), a.value), writeRepo.createSpecies(makeCtx(), b.value)])
				const oks = [r1, r2].filter((r) => r.isOk())
				const errs = [r1, r2].filter((r) => r.isErr())

				expect(oks.length).toBe(1)
				expect(errs.length).toBe(1)
				if (errs[0]?.isErr()) {
					expect(errs[0].error).toBeInstanceOf(ConflictError)
				}
			})
		})
	})

	describe("breeds", () => {
		describe("Happy cases", () => {
			test("lists breeds sorted by is_custom ASC, id ASC and allows identical breed name across different species", async () => {
				const dogRow = await pg.db.insertInto("pet_species").values({ code: "DOG", group: "CANINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()
				const catRow = await pg.db.insertInto("pet_species").values({ code: "CAT", group: "FELINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()

				const dogId = Number(dogRow.id)
				const catId = Number(catRow.id)

				const dogMixed = PetBreed.registerNew({ speciesId: dogId, code: "Mixed" })
				const catMixed = PetBreed.registerNew({ speciesId: catId, code: "Mixed" })
				if (dogMixed.isErr() || catMixed.isErr()) {
					return
				}

				const dogMixedRes = await writeRepo.createBreed(makeCtx(), dogMixed.value)
				const catMixedRes = await writeRepo.createBreed(makeCtx(), catMixed.value)
				expect(dogMixedRes.isOk()).toBe(true)
				expect(catMixedRes.isOk()).toBe(true)

				await pg.db
					.insertInto("pet_breeds")
					.values({ species_id: String(dogId), code: "Poodle", is_custom: false })
					.execute()

				const dogBreeds = await readRepo.listBreedsBySpeciesId(makeCtx(), dogId)
				expect(dogBreeds.isOk()).toBe(true)
				if (dogBreeds.isOk()) {
					expect(dogBreeds.value?.map((b) => b.code)).toEqual(["Poodle", "Mixed"])
				}

				const catBreeds = await readRepo.listBreedsBySpeciesId(makeCtx(), catId)
				expect(catBreeds.isOk()).toBe(true)
				if (catBreeds.isOk()) {
					expect(catBreeds.value?.map((b) => b.code)).toEqual(["Mixed"])
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns null from listBreedsBySpeciesId and NotFoundError from createBreed when species does not exist", async () => {
				const listRes = await readRepo.listBreedsBySpeciesId(makeCtx(), 999999)
				expect(listRes.isOk()).toBe(true)
				if (listRes.isOk()) {
					expect(listRes.value).toBeNull()
				}

				const breed = PetBreed.registerNew({ speciesId: 999999, code: "Unknown" })
				if (breed.isErr()) {
					return
				}
				const createRes = await writeRepo.createBreed(makeCtx(), breed.value)
				expect(createRes.isErr()).toBe(true)
				if (createRes.isErr()) {
					expect(createRes.error).toBeInstanceOf(NotFoundError)
				}
			})

			test("rejects case-insensitive duplicate breed within the same species", async () => {
				const dogRow = await pg.db.insertInto("pet_species").values({ code: "DOG", group: "CANINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()
				const dogId = Number(dogRow.id)

				const b1 = PetBreed.registerNew({ speciesId: dogId, code: "Shiba Inu" })
				const b2 = PetBreed.registerNew({ speciesId: dogId, code: "shiba inu" })
				if (b1.isErr() || b2.isErr()) {
					return
				}

				const r1 = await writeRepo.createBreed(makeCtx(), b1.value)
				expect(r1.isOk()).toBe(true)

				const r2 = await writeRepo.createBreed(makeCtx(), b2.value)
				expect(r2.isErr()).toBe(true)
				if (r2.isErr()) {
					expect(r2.error).toBeInstanceOf(ConflictError)
					if (r2.error instanceof ConflictError) {
						expect(r2.error.constraint).toBe("uq_pet_breeds_species_code")
					}
				}
			})
		})
	})
})
