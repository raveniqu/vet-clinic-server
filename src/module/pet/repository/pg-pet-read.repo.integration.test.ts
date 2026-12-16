import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { Kysely, sql } from "kysely"
import { PostgresJSDialect } from "kysely-postgres-js"
import postgres from "postgres"

import { RequestAbortedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { DB } from "src/shared/db/generated/db"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"
import { PgPetReadRepository } from "./pg-pet-read.repo"

let pg: TestPostgres
let roDb: Kysely<DB>
let roSql: postgres.Sql

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-aborted")
	}
	return { signal: controller.signal, actor: null }
}

async function seedOwner(params: {
	readonly code: string
	readonly type: "INDIVIDUAL" | "JURISTIC"
	readonly prefix: string
	readonly firstName: string
	readonly lastName: string | null
	readonly phoneNo: string
	readonly withResidentialAddress: boolean
}) {
	const owner = await pg.db
		.insertInto("owners")
		.values({
			code: params.code,
			type: params.type,
			prefix: params.prefix,
			first_name: params.firstName,
			last_name: params.lastName,
			tax_id: `enc-${params.code}`,
			tax_id_hash: params.type === "INDIVIDUAL" ? `hash-${params.code}` : null,
			date_of_birth: params.type === "INDIVIDUAL" ? "1990-05-15" : null,
			gender: params.type === "INDIVIDUAL" ? "MALE" : null,
			phone_no: params.phoneNo,
			email: `${params.code.toLowerCase()}@example.com`,
			line_id: `line-${params.code.toLowerCase()}`,
			acquisition_channel: "WALK_IN",
		})
		.returning("id")
		.executeTakeFirstOrThrow()

	if (params.withResidentialAddress) {
		await pg.db
			.insertInto("owner_addresses")
			.values({
				owner_id: owner.id,
				type: "RESIDENTIAL",
				is_default: true,
				address_line: "88/12 Sukhumvit 55",
				subdistrict: "Khlong Tan Nuea",
				district: "Watthana",
				province: "Bangkok",
				postal_code: "10110",
			})
			.execute()
	}

	return Number(owner.id)
}

async function seedSpecies(code: string, group: "CANINE" | "FELINE" | "EXOTIC") {
	const row = await pg.db.insertInto("pet_species").values({ code: code, group: group, is_custom: false }).returning("id").executeTakeFirstOrThrow()
	return Number(row.id)
}

async function seedBreed(speciesId: number, code: string) {
	const row = await pg.db
		.insertInto("pet_breeds")
		.values({ species_id: String(speciesId), code: code, is_custom: false })
		.returning("id")
		.executeTakeFirstOrThrow()
	return Number(row.id)
}

async function seedPet(params: {
	readonly code: string
	readonly ownerId: number
	readonly name: string
	readonly speciesId: number
	readonly breedId: number | null
	readonly status?: string
	readonly deletedAt?: Date | null
}) {
	const row = await pg.db
		.insertInto("pets")
		.values({
			code: params.code,
			owner_id: String(params.ownerId),
			name: params.name,
			species_id: String(params.speciesId),
			breed_id: params.breedId === null ? null : String(params.breedId),
			sex: "MALE",
			reproductive_status: "NEUTERED",
			date_of_birth: "2023-05-01",
			is_estimated_date_of_birth: false,
			color: "Brown",
			temperament: "DOCILE",
			status: params.status ?? "ACTIVE",
			deleted_at: params.deletedAt ?? null,
		})
		.returning("id")
		.executeTakeFirstOrThrow()
	return Number(row.id)
}

describe("PgPetReadRepository (integration)", () => {
	beforeAll(async () => {
		pg = await startTestPostgres()
		roSql = postgres(pg.connectionUri, {
			max: 2,
			connection: { default_transaction_read_only: true },
		})
		roDb = new Kysely<DB>({
			dialect: new PostgresJSDialect({ postgres: roSql }),
		})
	})

	afterAll(async () => {
		await roDb.destroy()
		await pg.stop()
	})

	beforeEach(async () => {
		await sql`TRUNCATE TABLE pet_weights, pets, pet_breeds, pet_species, owner_addresses, owner_consents, owners RESTART IDENTITY CASCADE`.execute(pg.db)
	})

	describe("listActive", () => {
		describe("Happy cases", () => {
			test("supports search with LIKE wildcard escaping, owner_id filter, sorting, and pagination short-circuit", async () => {
				const repo = new PgPetReadRepository(roDb)
				const owner1 = await seedOwner({
					code: "OWN-001",
					type: "INDIVIDUAL",
					prefix: "MR",
					firstName: "Somchai",
					lastName: "Jaidee",
					phoneNo: "0811111111",
					withResidentialAddress: true,
				})
				const owner2 = await seedOwner({
					code: "OWN-002",
					type: "JURISTIC",
					prefix: "COMMERCIAL",
					firstName: "Siam Pet Co.",
					lastName: null,
					phoneNo: "0822222222",
					withResidentialAddress: false,
				})
				const dogSpecies = await seedSpecies("DOG", "CANINE")
				const poodle = await seedBreed(dogSpecies, "Poodle")

				const pet1 = await seedPet({ code: "PET-202612-AA0001", ownerId: owner1, name: "Milo_100%", speciesId: dogSpecies, breedId: poodle })
				const pet2 = await seedPet({ code: "PET-202612-BB0002", ownerId: owner2, name: "MiloX1000", speciesId: dogSpecies, breedId: null })
				await seedPet({
					code: "PET-202612-CC0003",
					ownerId: owner1,
					name: "DeletedDog",
					speciesId: dogSpecies,
					breedId: poodle,
					deletedAt: new Date("2026-12-01T00:00:00.000Z"),
				})

				// Insert backdated and latest weights for pet1
				await pg.db
					.insertInto("pet_weights")
					.values([
						{ pet_id: String(pet1), weight_kg: "4.500", measured_at: new Date("2026-12-02T10:00:00.000Z") },
						{ pet_id: String(pet1), weight_kg: "3.200", measured_at: new Date("2026-12-01T10:00:00.000Z") },
						{ pet_id: String(pet1), weight_kg: "5.125", measured_at: new Date("2026-12-03T10:00:00.000Z") },
					])
					.execute()

				// Wildcard escaping: `_100%` should match only Milo_100%, not MiloX1000
				const searchRes = await repo.listActive(makeCtx(), {
					page: 1,
					limit: 20,
					search: "_100%",
					ownerId: null,
					sort: "id:desc",
				})
				expect(searchRes.isOk()).toBe(true)
				if (searchRes.isOk()) {
					expect(searchRes.value.totalItems).toBe(1)
					expect(searchRes.value.items).toHaveLength(1)
					expect(searchRes.value.items[0]?.id).toBe(pet1)
					expect(searchRes.value.items[0]?.isEstimatedDateOfBirth).toBe(false)
					expect(searchRes.value.items[0]?.latestWeightKg).toBe(5.125)
				}

				// Owner filter + JURISTIC owner lastName: null
				const ownerFilterRes = await repo.listActive(makeCtx(), {
					page: 1,
					limit: 20,
					search: null,
					ownerId: owner2,
					sort: "id:asc",
				})
				expect(ownerFilterRes.isOk()).toBe(true)
				if (ownerFilterRes.isOk()) {
					expect(ownerFilterRes.value.totalItems).toBe(1)
					expect(ownerFilterRes.value.items[0]?.id).toBe(pet2)
					expect(ownerFilterRes.value.items[0]?.latestWeightKg).toBeNull()
					expect(ownerFilterRes.value.items[0]?.owner.lastName).toBeNull()
				}

				// Out-of-range page short-circuits to empty items
				const outOfRange = await repo.listActive(makeCtx(), {
					page: 5,
					limit: 20,
					search: null,
					ownerId: null,
					sort: "id:desc",
				})
				expect(outOfRange.isOk()).toBe(true)
				if (outOfRange.isOk()) {
					expect(outOfRange.value.totalItems).toBe(2)
					expect(outOfRange.value.items).toEqual([])
				}
			})

			test("searches pets by owner phone_no prefix while rejecting middle-digit matches and escaping LIKE wildcards", async () => {
				const repo = new PgPetReadRepository(roDb)
				const ownerTarget = await seedOwner({
					code: "OWN-PHONE-1",
					type: "INDIVIDUAL",
					prefix: "MR",
					firstName: "Somchai",
					lastName: "PhoneOne",
					phoneNo: "0911858344",
					withResidentialAddress: false,
				})
				const ownerMiddleMatch = await seedOwner({
					code: "OWN-PHONE-2",
					type: "INDIVIDUAL",
					prefix: "MS",
					firstName: "Suda",
					lastName: "MiddleDigits",
					phoneNo: "0820911999",
					withResidentialAddress: false,
				})
				const ownerWildcard = await seedOwner({
					code: "OWN-PHONE-3",
					type: "INDIVIDUAL",
					prefix: "MR",
					firstName: "Wild",
					lastName: "Card",
					phoneNo: "091_858344",
					withResidentialAddress: false,
				})
				const dogSpecies = await seedSpecies("DOG", "CANINE")

				const petA = await seedPet({ code: "PET-202612-AA0011", ownerId: ownerTarget, name: "Lucky", speciesId: dogSpecies, breedId: null })
				const petB = await seedPet({ code: "PET-202612-AA0012", ownerId: ownerTarget, name: "Mochi", speciesId: dogSpecies, breedId: null })
				await seedPet({
					code: "PET-202612-AA0013",
					ownerId: ownerTarget,
					name: "DeletedPet",
					speciesId: dogSpecies,
					breedId: null,
					deletedAt: new Date("2026-12-01T00:00:00.000Z"),
				})
				await seedPet({ code: "PET-202612-BB0014", ownerId: ownerMiddleMatch, name: "MiddleDog", speciesId: dogSpecies, breedId: null })
				const petWildcard = await seedPet({ code: "PET-202612-CC0015", ownerId: ownerWildcard, name: "WildDog", speciesId: dogSpecies, breedId: null })

				// Full phone match
				const fullPhoneRes = await repo.listActive(makeCtx(), {
					page: 1,
					limit: 20,
					search: "0911858344",
					ownerId: null,
					sort: "id:asc",
				})
				expect(fullPhoneRes.isOk()).toBe(true)
				if (fullPhoneRes.isOk()) {
					expect(fullPhoneRes.value.totalItems).toBe(2)
					expect(fullPhoneRes.value.items.map((item) => item.id)).toEqual([petA, petB])
				}

				// Prefix match excludes ownerMiddleMatch (0820911999)
				const prefixRes = await repo.listActive(makeCtx(), {
					page: 1,
					limit: 20,
					search: "0911",
					ownerId: null,
					sort: "id:asc",
				})
				expect(prefixRes.isOk()).toBe(true)
				if (prefixRes.isOk()) {
					expect(prefixRes.value.totalItems).toBe(2)
					expect(prefixRes.value.items.map((item) => item.id)).toEqual([petA, petB])
				}

				// Middle digits only must NOT match
				const middleRes = await repo.listActive(makeCtx(), {
					page: 1,
					limit: 20,
					search: "858344",
					ownerId: null,
					sort: "id:desc",
				})
				expect(middleRes.isOk()).toBe(true)
				if (middleRes.isOk()) {
					expect(middleRes.value.totalItems).toBe(0)
					expect(middleRes.value.items).toEqual([])
				}

				// Escaped wildcard '_' in phone prefix matches literal '091_858344', not '0911858344'
				const wildcardRes = await repo.listActive(makeCtx(), {
					page: 1,
					limit: 20,
					search: "091_",
					ownerId: null,
					sort: "id:asc",
				})
				expect(wildcardRes.isOk()).toBe(true)
				if (wildcardRes.isOk()) {
					expect(wildcardRes.value.totalItems).toBe(1)
					expect(wildcardRes.value.items.map((item) => item.id)).toEqual([petWildcard])
				}

				// Combined search + ownerId filter composes via AND
				const combinedRes = await repo.listActive(makeCtx(), {
					page: 1,
					limit: 20,
					search: "0911",
					ownerId: ownerMiddleMatch,
					sort: "id:desc",
				})
				expect(combinedRes.isOk()).toBe(true)
				if (combinedRes.isOk()) {
					expect(combinedRes.value.totalItems).toBe(0)
					expect(combinedRes.value.items).toEqual([])
				}
			})
		})
	})

	describe("getStatistics", () => {
		describe("Happy cases", () => {
			test("returns zeros when empty and counts non-deleted pets across all statuses by species group", async () => {
				const repo = new PgPetReadRepository(roDb)

				const emptyRes = await repo.getStatistics(makeCtx())
				expect(emptyRes.isOk()).toBe(true)
				if (emptyRes.isOk()) {
					expect(emptyRes.value).toEqual({ totalPets: 0, totalDogs: 0, totalCats: 0 })
				}

				const ownerId = await seedOwner({
					code: "OWN-010",
					type: "INDIVIDUAL",
					prefix: "MR",
					firstName: "Test",
					lastName: "Owner",
					phoneNo: "0810000000",
					withResidentialAddress: false,
				})
				const dogSpecies = await seedSpecies("DOG", "CANINE")
				const catSpecies = await seedSpecies("CAT", "FELINE")
				const birdSpecies = await seedSpecies("BIRD", "EXOTIC")

				await seedPet({ code: "PET-1", ownerId: ownerId, name: "Dog1", speciesId: dogSpecies, breedId: null, status: "ACTIVE" })
				await seedPet({ code: "PET-2", ownerId: ownerId, name: "Dog2", speciesId: dogSpecies, breedId: null, status: "DECEASED" })
				await seedPet({ code: "PET-3", ownerId: ownerId, name: "Cat1", speciesId: catSpecies, breedId: null, status: "LOST" })
				await seedPet({ code: "PET-4", ownerId: ownerId, name: "Bird1", speciesId: birdSpecies, breedId: null, status: "ACTIVE" })
				await seedPet({
					code: "PET-5",
					ownerId: ownerId,
					name: "DeletedDog",
					speciesId: dogSpecies,
					breedId: null,
					status: "ACTIVE",
					deletedAt: new Date("2026-12-01T00:00:00.000Z"),
				})

				const statsRes = await repo.getStatistics(makeCtx())
				expect(statsRes.isOk()).toBe(true)
				if (statsRes.isOk()) {
					expect(statsRes.value).toEqual({ totalPets: 4, totalDogs: 2, totalCats: 1 })
				}
			})
		})
	})

	describe("findActiveById", () => {
		describe("Happy cases", () => {
			test("derives registration_weight_kg by id ASC (immune to backdated measured_at) and latest_weight_kg by measured_at DESC, id DESC", async () => {
				const repo = new PgPetReadRepository(roDb)
				const ownerId = await seedOwner({
					code: "OWN-020",
					type: "INDIVIDUAL",
					prefix: "MS",
					firstName: "Nida",
					lastName: "Srisuk",
					phoneNo: "0891112222",
					withResidentialAddress: true,
				})
				const dogSpecies = await seedSpecies("DOG", "CANINE")
				const breedId = await seedBreed(dogSpecies, "Golden Retriever")
				const petId = await seedPet({ code: "PET-202612-XY0001", ownerId: ownerId, name: "Lucky", speciesId: dogSpecies, breedId: breedId })

				// First inserted row (id=1) is registration weight (10.500), even though row 2 is backdated earlier!
				await pg.db
					.insertInto("pet_weights")
					.values({ pet_id: String(petId), weight_kg: "10.500", measured_at: new Date("2026-12-05T10:00:00.000Z") })
					.execute()
				await pg.db
					.insertInto("pet_weights")
					.values({ pet_id: String(petId), weight_kg: "8.250", measured_at: new Date("2026-11-01T10:00:00.000Z") })
					.execute()
				await pg.db
					.insertInto("pet_weights")
					.values({ pet_id: String(petId), weight_kg: "11.750", measured_at: new Date("2026-12-06T10:00:00.000Z") })
					.execute()

				const res = await repo.findActiveById(makeCtx(), petId)
				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value).not.toBeNull()
					expect(res.value?.registrationWeightKg).toBe(10.5)
					expect(res.value?.latestWeightKg).toBe(11.75)
					expect(res.value?.owner.residentialAddress).not.toBeNull()
					expect(res.value?.owner.residentialAddress?.postalCode).toBe("10110")
				}
			})

			test("handles JURISTIC owner, missing residential address, and no weight rows", async () => {
				const repo = new PgPetReadRepository(roDb)
				const ownerId = await seedOwner({
					code: "OWN-021",
					type: "JURISTIC",
					prefix: "COMMERCIAL",
					firstName: "Clinic Corp",
					lastName: null,
					phoneNo: "0893334444",
					withResidentialAddress: false,
				})
				const catSpecies = await seedSpecies("CAT", "FELINE")
				const petId = await seedPet({ code: "PET-202612-ZZ0001", ownerId: ownerId, name: "Mochi", speciesId: catSpecies, breedId: null })

				const res = await repo.findActiveById(makeCtx(), petId)
				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value?.registrationWeightKg).toBeNull()
					expect(res.value?.latestWeightKg).toBeNull()
					expect(res.value?.owner.type).toBe("JURISTIC")
					expect(res.value?.owner.lastName).toBeNull()
					expect(res.value?.owner.residentialAddress).toBeNull()
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns null for soft-deleted pet", async () => {
				const repo = new PgPetReadRepository(roDb)
				const ownerId = await seedOwner({
					code: "OWN-022",
					type: "INDIVIDUAL",
					prefix: "MR",
					firstName: "A",
					lastName: "B",
					phoneNo: "0810000001",
					withResidentialAddress: false,
				})
				const dogSpecies = await seedSpecies("DOG", "CANINE")
				const petId = await seedPet({
					code: "PET-DEL-1",
					ownerId: ownerId,
					name: "Ghost",
					speciesId: dogSpecies,
					breedId: null,
					deletedAt: new Date("2026-12-01T00:00:00.000Z"),
				})

				const res = await repo.findActiveById(makeCtx(), petId)
				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value).toBeNull()
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is already aborted", async () => {
				const repo = new PgPetReadRepository(roDb)
				const res = await repo.findActiveById(makeCtx(true), 1)
				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(RequestAbortedError)
				}
			})
		})
	})
})
