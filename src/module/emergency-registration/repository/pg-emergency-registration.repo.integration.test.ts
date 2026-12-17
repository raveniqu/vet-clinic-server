import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { sql } from "kysely"

import { createApp } from "src/app"
import { ConflictError, DomainValidationError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { createEmergencyRegistrationModule } from "src/module/emergency-registration"
import type { EmergencyRegistrationUnitOfWorkRepos } from "src/module/emergency-registration/domain/emergency-registration.repo"
import { PgEmergencyRegistrationRepository } from "src/module/emergency-registration/repository/pg-emergency-registration.repo"
import { RegisterEmergencyService } from "src/module/emergency-registration/use-case/command/register-emergency/register-emergency.service"
import { createOwnerModule } from "src/module/owner"
import { createPetModule } from "src/module/pet"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"

let pg: TestPostgres

const TEST_ENCRYPTION_KEY = new Uint8Array(32).fill(0x11)
const TEST_HMAC_KEY = new Uint8Array(32).fill(0x22)
const FIXED_NOW = "2026-12-11T10:00:00.000Z"

function makeCtx(): RequestContext {
	return { signal: new AbortController().signal, actor: null }
}

function makeService(nextLetters = "AB") {
	const uow = new KyselyUnitOfWork<EmergencyRegistrationUnitOfWorkRepos>(pg.db, (tx) => ({
		emergencyRegistrations: new PgEmergencyRegistrationRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	return new RegisterEmergencyService(uow, { now: () => new Date(FIXED_NOW) }, { nextTwoLetters: () => nextLetters })
}

function makeFullApp() {
	const clock = { now: () => new Date(FIXED_NOW) }
	const ownerModule = createOwnerModule({
		rwDb: pg.db,
		roDb: pg.db,
		clock: clock,
		taxIdEncryptionKey: TEST_ENCRYPTION_KEY,
		taxIdHmacKey: TEST_HMAC_KEY,
	})
	const petModule = createPetModule({
		rwDb: pg.db,
		roDb: pg.db,
		clock: clock,
	})
	const emergencyRegistrationModule = createEmergencyRegistrationModule({
		rwDb: pg.db,
		clock: clock,
	})

	return createApp({
		nodeEnv: "test",
		corsOrigins: ["http://localhost:3000"],
		ownerRoutes: ownerModule.routes,
		petRoutes: petModule.routes,
		emergencyRegistrationRoutes: emergencyRegistrationModule.routes,
	})
}

async function seedSpecies(code = "DOG", group = "CANINE"): Promise<number> {
	const row = await pg.db.insertInto("pet_species").values({ code: code, group: group, is_custom: false }).returning("id").executeTakeFirstOrThrow()
	return Number(row.id)
}

beforeAll(async () => {
	pg = await startTestPostgres()
})

afterAll(async () => {
	await pg.stop()
})

beforeEach(async () => {
	await sql`TRUNCATE TABLE pet_weights, pets, pet_breeds, pet_species, owner_consents, owner_addresses, owners, running_number_sequences RESTART IDENTITY CASCADE`.execute(pg.db)
})

describe("PgEmergencyRegistrationRepository (integration)", () => {
	describe("RegisterEmergencyService with PostgreSQL 18", () => {
		describe("Happy cases", () => {
			test("atomically inserts INDIVIDUAL WALK_IN owner (null profile fields, zero addresses/consents) and ACTIVE DOCILE pet (zero weights)", async () => {
				const speciesId = await seedSpecies()
				const service = makeService("XY")

				const result = await service.execute(makeCtx(), {
					prefix: "MR",
					firstName: "สมชาย",
					phoneNo: "0812345678",
					petName: "มะลิ",
					petSpeciesId: speciesId,
				})

				expect(result.isOk()).toBe(true)
				const { ownerId, petId } = result._unsafeUnwrap()

				const owner = await pg.db.selectFrom("owners").selectAll().where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				expect(owner.code).toBe("OWN-202612-XY0001")
				expect(owner.type).toBe("INDIVIDUAL")
				expect(owner.prefix).toBe("MR")
				expect(owner.first_name).toBe("สมชาย")
				expect(owner.last_name).toBeNull()
				expect(owner.tax_id).toBeNull()
				expect(owner.tax_id_hash).toBeNull()
				expect(owner.date_of_birth).toBeNull()
				expect(owner.gender).toBeNull()
				expect(owner.phone_no).toBe("0812345678")
				expect(owner.email).toBeNull()
				expect(owner.line_id).toBeNull()
				expect(owner.acquisition_channel).toBe("WALK_IN")
				expect(owner.deleted_at).toBeNull()

				const addresses = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(ownerId)).execute()
				const consents = await pg.db.selectFrom("owner_consents").selectAll().where("owner_id", "=", String(ownerId)).execute()
				expect(addresses).toHaveLength(0)
				expect(consents).toHaveLength(0)

				const pet = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()
				expect(pet.code).toBe("PET-202612-XY0001")
				expect(Number(pet.owner_id)).toBe(ownerId)
				expect(pet.name).toBe("มะลิ")
				expect(Number(pet.species_id)).toBe(speciesId)
				expect(pet.breed_id).toBeNull()
				expect(pet.sex).toBe("UNKNOWN")
				expect(pet.reproductive_status).toBe("UNKNOWN")
				expect(pet.date_of_birth).toBeNull()
				expect(pet.is_estimated_date_of_birth).toBe(false)
				expect(pet.color).toBeNull()
				expect(pet.temperament).toBe("DOCILE")
				expect(pet.initial_allergy_history).toBeNull()
				expect(pet.initial_medical_history).toBeNull()
				expect(pet.microchip_number).toBeNull()
				expect(pet.status).toBe("ACTIVE")

				const weights = await pg.db.selectFrom("pet_weights").selectAll().where("pet_id", "=", String(petId)).execute()
				expect(weights).toHaveLength(0)
			})

			test("allows reusing phone_no of a soft-deleted owner", async () => {
				const speciesId = await seedSpecies()
				await pg.db
					.insertInto("owners")
					.values({
						code: "OWN-202611-AA0001",
						type: "INDIVIDUAL",
						prefix: "MS",
						first_name: "เก่า",
						phone_no: "0899998888",
						acquisition_channel: "WALK_IN",
						deleted_at: new Date("2026-12-01T00:00:00.000Z"),
					})
					.execute()

				const result = await makeService("ZZ").execute(makeCtx(), {
					prefix: "MR",
					firstName: "ใหม่",
					phoneNo: "0899998888",
					petName: "โชค",
					petSpeciesId: speciesId,
				})

				expect(result.isOk()).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("returns DomainValidationError and rolls back when pet_species_id does not exist", async () => {
				const result = await makeService().execute(makeCtx(), {
					prefix: "MR",
					firstName: "สมชาย",
					phoneNo: "0812345678",
					petName: "มะลิ",
					petSpeciesId: 9999,
				})

				expect(result.isErr()).toBe(true)
				const error = result._unsafeUnwrapErr()
				expect(error).toBeInstanceOf(DomainValidationError)
				expect(error.message).toBe("Pet species not found.")

				const owners = await pg.db.selectFrom("owners").select("id").execute()
				const pets = await pg.db.selectFrom("pets").select("id").execute()
				const sequences = await pg.db.selectFrom("running_number_sequences").select("prefix").execute()
				expect(owners).toHaveLength(0)
				expect(pets).toHaveLength(0)
				expect(sequences).toHaveLength(0)
			})

			test("returns ConflictError (409) on active phone_no collision and rolls back transaction", async () => {
				const speciesId = await seedSpecies()
				const first = await makeService("AA").execute(makeCtx(), {
					prefix: "MR",
					firstName: "คนแรก",
					phoneNo: "0811112222",
					petName: "ด่าง",
					petSpeciesId: speciesId,
				})
				expect(first.isOk()).toBe(true)

				const second = await makeService("BB").execute(makeCtx(), {
					prefix: "MS",
					firstName: "คนซ้ำ",
					phoneNo: "0811112222",
					petName: "ดำ",
					petSpeciesId: speciesId,
				})

				expect(second.isErr()).toBe(true)
				const error = second._unsafeUnwrapErr()
				expect(error).toBeInstanceOf(ConflictError)
				expect(error.message).toBe("An active owner with this phone_no already exists.")

				const owners = await pg.db.selectFrom("owners").select("id").execute()
				const pets = await pg.db.selectFrom("pets").select("id").execute()
				expect(owners).toHaveLength(1)
				expect(pets).toHaveLength(1)
			})
		})

		describe("Exception cases", () => {
			test("rolls back owner insert atomically and surfaces UnexpectedError (500) when pet insert fails on code collision", async () => {
				const speciesId = await seedSpecies()
				// Seed an existing owner + pet occupying PET-202612-CC0001
				const seedOwner = await pg.db
					.insertInto("owners")
					.values({
						code: "OWN-202611-ZZ0001",
						type: "INDIVIDUAL",
						prefix: "MR",
						first_name: "เจ้าของเดิม",
						phone_no: "0800000001",
						acquisition_channel: "WALK_IN",
					})
					.returning("id")
					.executeTakeFirstOrThrow()
				await pg.db
					.insertInto("pets")
					.values({
						code: "PET-202612-CC0001",
						owner_id: seedOwner.id,
						name: "ตัวเดิม",
						species_id: String(speciesId),
						temperament: "DOCILE",
					})
					.execute()

				// Next emergency registration allocates PET-202612-CC0001 -> collides on pets.code
				const result = await makeService("CC").execute(makeCtx(), {
					prefix: "MRS",
					firstName: "เจ้าของใหม่",
					phoneNo: "0800000002",
					petName: "ตัวใหม่",
					petSpeciesId: speciesId,
				})

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)

				// Owner insert must be rolled back atomically: only the seed owner remains
				const owners = await pg.db.selectFrom("owners").select("id").execute()
				const pets = await pg.db.selectFrom("pets").select("id").execute()
				expect(owners).toHaveLength(1)
				expect(pets).toHaveLength(1)
			})

			test("surfaces UnexpectedError (500) on owner code collision", async () => {
				const speciesId = await seedSpecies()
				await pg.db
					.insertInto("owners")
					.values({
						code: "OWN-202612-DD0001",
						type: "INDIVIDUAL",
						prefix: "MR",
						first_name: "เจ้าของเดิม",
						phone_no: "0800000003",
						acquisition_channel: "WALK_IN",
					})
					.execute()

				const result = await makeService("DD").execute(makeCtx(), {
					prefix: "MR",
					firstName: "เจ้าของใหม่",
					phoneNo: "0800000004",
					petName: "มะลิ",
					petSpeciesId: speciesId,
				})

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})

	describe("Cross-endpoint compatibility via createApp", () => {
		test("emergency-registered owner and pet work seamlessly with GET/PUT/DELETE /api/v1/owners and GET/POST /api/v1/pets", async () => {
			const speciesId = await seedSpecies()
			const app = makeFullApp()

			// 1. Emergency registration
			const regRes = await app.handle(
				new Request("http://localhost/api/v1/emergency-registrations", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						prefix: "MR",
						first_name: "สมชาย",
						phone_no: "0812345678",
						pet_name: "มะลิ",
						pet_species_id: speciesId,
					}),
				})
			)
			expect(regRes.status).toBe(201)
			expect(regRes.headers.get("location")).toBeNull()
			const { owner_id, pet_id } = (await regRes.json()) as { owner_id: number; pet_id: number }

			// 2. GET /api/v1/owners
			const listOwnersRes = await app.handle(new Request("http://localhost/api/v1/owners"))
			expect(listOwnersRes.status).toBe(200)
			const listOwnersBody = (await listOwnersRes.json()) as { data: Array<{ id: number; tax_id: string | null; address: string | null }> }
			expect(listOwnersBody.data).toHaveLength(1)
			expect(listOwnersBody.data[0]?.id).toBe(owner_id)
			expect(listOwnersBody.data[0]?.tax_id).toBeNull()
			expect(listOwnersBody.data[0]?.address).toBeNull()

			// 3. GET /api/v1/owners/:id
			const getOwnerRes = await app.handle(new Request(`http://localhost/api/v1/owners/${owner_id}`))
			expect(getOwnerRes.status).toBe(200)
			const getOwnerBody = (await getOwnerRes.json()) as {
				tax_id: string | null
				addresses: { residential: unknown; billing: unknown }
				consents: { privacy_policy: boolean; appointment: boolean }
			}
			expect(getOwnerBody.tax_id).toBeNull()
			expect(getOwnerBody.addresses).toEqual({ residential: null, billing: null })
			expect(getOwnerBody.consents).toEqual({ privacy_policy: false, appointment: false })

			// 4. GET /api/v1/pets & GET /api/v1/pets/:id
			const listPetsRes = await app.handle(new Request("http://localhost/api/v1/pets"))
			expect(listPetsRes.status).toBe(200)
			const listPetsBody = (await listPetsRes.json()) as { data: Array<{ id: number; owner: { last_name: string | null } }> }
			expect(listPetsBody.data).toHaveLength(1)
			expect(listPetsBody.data[0]?.id).toBe(pet_id)
			expect(listPetsBody.data[0]?.owner.last_name).toBeNull()

			const getPetRes = await app.handle(new Request(`http://localhost/api/v1/pets/${pet_id}`))
			expect(getPetRes.status).toBe(200)
			const getPetBody = (await getPetRes.json()) as {
				temperament: string
				sex: string
				reproductive_status: string
				status: string
				owner: { last_name: string | null; residential_address: unknown }
			}
			expect(getPetBody.temperament).toBe("DOCILE")
			expect(getPetBody.sex).toBe("UNKNOWN")
			expect(getPetBody.reproductive_status).toBe("UNKNOWN")
			expect(getPetBody.status).toBe("ACTIVE")
			expect(getPetBody.owner.last_name).toBeNull()
			expect(getPetBody.owner.residential_address).toBeNull()

			// 4b. PUT /api/v1/pets/:id & POST /api/v1/pets/:id/weights (Story 16 clinical enrichment)
			const updatePetRes = await app.handle(
				new Request(`http://localhost/api/v1/pets/${pet_id}`, {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						owner_id: owner_id,
						name: "มะลิอัปเดต",
						species_id: speciesId,
						sex: "FEMALE",
						reproductive_status: "NEUTERED",
						date_of_birth: "2024-01-15",
						is_estimated_date_of_birth: false,
						color: "ขาว",
						temperament: "NERVOUS",
					}),
				})
			)
			expect(updatePetRes.status).toBe(204)

			const recordWeightRes = await app.handle(
				new Request(`http://localhost/api/v1/pets/${pet_id}/weights`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ new_weight_kg: 4.25 }),
				})
			)
			expect(recordWeightRes.status).toBe(201)
			const recordWeightBody = (await recordWeightRes.json()) as { id: number }
			expect(recordWeightBody.id).toBeGreaterThanOrEqual(1)

			const getUpdatedPetRes = await app.handle(new Request(`http://localhost/api/v1/pets/${pet_id}`))
			expect(getUpdatedPetRes.status).toBe(200)
			const getUpdatedPetBody = (await getUpdatedPetRes.json()) as {
				pet_name: string
				sex: string
				temperament: string
				latest_weight_kg: number | null
			}
			expect(getUpdatedPetBody.pet_name).toBe("มะลิอัปเดต")
			expect(getUpdatedPetBody.sex).toBe("FEMALE")
			expect(getUpdatedPetBody.temperament).toBe("NERVOUS")
			expect(getUpdatedPetBody.latest_weight_kg).toBe(4.25)

			// 5. POST /api/v1/pets (second pet for same emergency owner)
			const addPetRes = await app.handle(
				new Request("http://localhost/api/v1/pets", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						owner_id: owner_id,
						name: "ถุงเงิน",
						species_id: speciesId,
						sex: "MALE",
						reproductive_status: "INTACT",
						temperament: "DOCILE",
					}),
				})
			)
			expect(addPetRes.status).toBe(201)
			const addPetBody = (await addPetRes.json()) as { id: number }

			// 6. PUT /api/v1/owners/:id (complete deferred profile)
			const putOwnerRes = await app.handle(
				new Request(`http://localhost/api/v1/owners/${owner_id}`, {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						type: "INDIVIDUAL",
						prefix: "MR",
						first_name: "สมชาย",
						last_name: "ใจดี",
						tax_id: "8627480061811",
						date_of_birth: "1990-05-15",
						gender: "MALE",
						phone_no: "0812345678",
						acquisition_channel: "WALK_IN",
						addresses: {
							residential: {
								address_line: "88/12 ซอยสุขุมวิท 55",
								subdistrict: "คลองตันเหนือ",
								district: "วัฒนา",
								province: "กรุงเทพมหานคร",
								postal_code: "10110",
							},
							billing: null,
						},
						consents: {
							privacy_policy: true,
							appointment: false,
						},
					}),
				})
			)
			expect(putOwnerRes.status).toBe(204)

			// 7. Verify completed profile
			const getCompletedOwnerRes = await app.handle(new Request(`http://localhost/api/v1/owners/${owner_id}`))
			expect(getCompletedOwnerRes.status).toBe(200)
			const completedBody = (await getCompletedOwnerRes.json()) as {
				last_name: string | null
				tax_id: string | null
				consents: { privacy_policy: boolean; appointment: boolean }
			}
			expect(completedBody.last_name).toBe("ใจดี")
			expect(completedBody.tax_id).not.toBeNull()
			expect(completedBody.consents).toEqual({ privacy_policy: true, appointment: false })

			// 8. DELETE /api/v1/owners/:id (409 while active pets exist, then 204 after deleting pets)
			const blockedDelRes = await app.handle(new Request(`http://localhost/api/v1/owners/${owner_id}`, { method: "DELETE" }))
			expect(blockedDelRes.status).toBe(409)

			expect((await app.handle(new Request(`http://localhost/api/v1/pets/${pet_id}`, { method: "DELETE" }))).status).toBe(204)
			expect((await app.handle(new Request(`http://localhost/api/v1/pets/${addPetBody.id}`, { method: "DELETE" }))).status).toBe(204)

			const delOwnerRes = await app.handle(new Request(`http://localhost/api/v1/owners/${owner_id}`, { method: "DELETE" }))
			expect(delOwnerRes.status).toBe(204)
		})
	})
})
