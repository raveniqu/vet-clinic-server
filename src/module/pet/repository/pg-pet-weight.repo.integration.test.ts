import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import { DomainValidationError, NotFoundError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { PgPetWeightReadRepository } from "src/module/pet/repository/pg-pet-weight-read.repo"
import { PgPetWeightRepository } from "src/module/pet/repository/pg-pet-weight.repo"
import { type RecordPetWeightRepos, RecordPetWeightService } from "src/module/pet/use-case/command/record-pet-weight/record-pet-weight.service"
import { ListPetWeightsService } from "src/module/pet/use-case/query/list-pet-weights/list-pet-weights.service"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"

function makeCtx(): RequestContext {
	return { signal: new AbortController().signal, actor: null }
}

const realClock: Clock = { now: () => new Date() }

async function seedPet(
	db: Kysely<DB>,
	options: {
		readonly status?: string
		readonly deletedAt?: Date | null
		readonly suffix: string
	}
): Promise<number> {
	const owner = await db
		.insertInto("owners")
		.values({
			code: `OWN-${options.suffix}`,
			type: "INDIVIDUAL",
			prefix: "MR",
			first_name: "Somchai",
			last_name: "Jaidee",
			tax_id: `enc-${options.suffix}`,
			tax_id_hash: `hash-${options.suffix}`,
			phone_no: "0812345678",
			acquisition_channel: "WALK_IN",
		})
		.returning("id")
		.executeTakeFirstOrThrow()

	const species = await db
		.insertInto("pet_species")
		.values({
			code: `DOG-${options.suffix}`,
			group: "CANINE",
			is_custom: false,
		})
		.returning("id")
		.executeTakeFirstOrThrow()

	const pet = await db
		.insertInto("pets")
		.values({
			owner_id: owner.id,
			species_id: species.id,
			code: `PET-${options.suffix}`,
			name: `Buddy-${options.suffix}`,
			sex: "MALE",
			reproductive_status: "INTACT",
			temperament: "DOCILE",
			status: options.status ?? "ACTIVE",
			deleted_at: options.deletedAt ?? null,
		})
		.returning("id")
		.executeTakeFirstOrThrow()

	return Number(pet.id)
}

describe("PgPetWeight repositories (integration)", () => {
	let pg: TestPostgres
	let recordService: RecordPetWeightService
	let listService: ListPetWeightsService

	beforeAll(async () => {
		pg = await startTestPostgres()
		const uow = new KyselyUnitOfWork<RecordPetWeightRepos>(pg.db, (tx) => ({
			petWeights: new PgPetWeightRepository(tx),
		}))
		recordService = new RecordPetWeightService(uow, realClock)
		listService = new ListPetWeightsService(new PgPetWeightReadRepository(pg.db))
	})

	afterAll(async () => {
		await pg.stop()
	})

	beforeEach(async () => {
		await pg.db.deleteFrom("pet_weights").execute()
		await pg.db.deleteFrom("pets").execute()
		await pg.db.deleteFrom("pet_species").execute()
		await pg.db.deleteFrom("owners").execute()
	})

	describe("RecordPetWeightService & ListPetWeightsService", () => {
		describe("Happy cases", () => {
			test("records default NOW(), blank measured_at, and backdated weights, and lists them sorted measured_at DESC, id DESC", async () => {
				const petId = await seedPet(pg.db, { suffix: "001" })

				const t1 = "2026-01-10T10:00:00.000Z"
				const r1 = await recordService.execute(makeCtx(), { petId: petId, weightKg: 3.125, measuredAt: t1 })
				const r2 = await recordService.execute(makeCtx(), { petId: petId, weightKg: 3.5, measuredAt: t1 })
				const r3 = await recordService.execute(makeCtx(), { petId: petId, weightKg: 4.2, measuredAt: "   " })

				expect(r1.isOk()).toBe(true)
				expect(r2.isOk()).toBe(true)
				expect(r3.isOk()).toBe(true)

				const listResult = await listService.execute(makeCtx(), { petId: petId })
				expect(listResult.isOk()).toBe(true)
				if (listResult.isOk() && r1.isOk() && r2.isOk() && r3.isOk()) {
					const weights = listResult.value.weights
					expect(weights).toHaveLength(3)
					// r3 used server NOW() (newest), then r2 and r1 share t1 so id DESC puts r2 before r1
					expect(weights[0]?.id).toBe(r3.value.id)
					expect(weights[0]?.weightKg).toBe(4.2)
					expect(weights[1]?.id).toBe(r2.value.id)
					expect(weights[1]?.weightKg).toBe(3.5)
					expect(weights[1]?.measuredAt).toBe(t1)
					expect(weights[2]?.id).toBe(r1.value.id)
					expect(weights[2]?.weightKg).toBe(3.125)
					expect(weights[2]?.measuredAt).toBe(t1)
				}
			})

			test("allows recording backdated weight for non-ACTIVE (DECEASED) non-deleted pet", async () => {
				const petId = await seedPet(pg.db, { suffix: "002", status: "DECEASED" })

				const rec = await recordService.execute(makeCtx(), {
					petId: petId,
					weightKg: 6.75,
					measuredAt: "2025-11-01T08:00:00.000Z",
				})
				const list = await listService.execute(makeCtx(), { petId: petId })

				expect(rec.isOk()).toBe(true)
				expect(list.isOk()).toBe(true)
				if (list.isOk()) {
					expect(list.value.weights).toHaveLength(1)
					expect(list.value.weights[0]?.weightKg).toBe(6.75)
				}
			})

			test("returns empty array when active pet has no weight rows", async () => {
				const petId = await seedPet(pg.db, { suffix: "003" })

				const list = await listService.execute(makeCtx(), { petId: petId })

				expect(list.isOk()).toBe(true)
				if (list.isOk()) {
					expect(list.value.weights).toEqual([])
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError on unknown or soft-deleted pet for both record and list", async () => {
				const deletedPetId = await seedPet(pg.db, { suffix: "004", deletedAt: new Date("2026-01-01T00:00:00Z") })

				for (const petId of [999999, deletedPetId]) {
					const rec = await recordService.execute(makeCtx(), { petId: petId, weightKg: 4 })
					const list = await listService.execute(makeCtx(), { petId: petId })

					expect(rec.isErr()).toBe(true)
					if (rec.isErr()) {
						expect(rec.error).toBeInstanceOf(NotFoundError)
					}
					expect(list.isErr()).toBe(true)
					if (list.isErr()) {
						expect(list.error).toBeInstanceOf(NotFoundError)
					}
				}
			})

			test("rejects invalid weight or future measured_at with DomainValidationError", async () => {
				const petId = await seedPet(pg.db, { suffix: "005" })
				const future = new Date(Date.now() + 60_000).toISOString()

				const badWeight = await recordService.execute(makeCtx(), { petId: petId, weightKg: 1.2345 })
				const futureDate = await recordService.execute(makeCtx(), { petId: petId, weightKg: 4, measuredAt: future })

				expect(badWeight.isErr()).toBe(true)
				if (badWeight.isErr()) {
					expect(badWeight.error).toBeInstanceOf(DomainValidationError)
				}
				expect(futureDate.isErr()).toBe(true)
				if (futureDate.isErr()) {
					expect(futureDate.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("FOR KEY SHARE waits for concurrent soft-delete FOR UPDATE and returns NotFoundError after delete commits", async () => {
				const petId = await seedPet(pg.db, { suffix: "006" })

				let releaseDeleteTx: (() => void) | undefined
				const deleteLockAcquired = new Promise<void>((resolve) => {
					const deletePromise = pg.db.transaction().execute(async (tx) => {
						await tx.selectFrom("pets").select("id").where("id", "=", String(petId)).forUpdate().executeTakeFirstOrThrow()
						resolve()
						await new Promise<void>((done) => {
							releaseDeleteTx = done
						})
						await tx.updateTable("pets").set({ deleted_at: new Date(), updated_at: new Date() }).where("id", "=", String(petId)).execute()
					})
					void deletePromise
				})

				await deleteLockAcquired
				const recordPromise = recordService.execute(makeCtx(), { petId: petId, weightKg: 5 })
				await new Promise((r) => setTimeout(r, 50))
				releaseDeleteTx?.()

				const result = await recordPromise
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
				}
			})
		})
	})
})
