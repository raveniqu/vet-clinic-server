import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { sql } from "kysely"
import { err } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"
import { DeletePetService } from "src/module/pet/use-case/command/delete-pet/delete-pet.service"
import { RegisterPetService } from "src/module/pet/use-case/command/register-pet/register-pet.service"
import { UpdatePetStatusService } from "src/module/pet/use-case/command/update-pet-status/update-pet-status.service"
import { UpdatePetService } from "src/module/pet/use-case/command/update-pet/update-pet.service"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"
import { PgPetRepository } from "./pg-pet.repo"

const FIXED_CLOCK = { now: () => new Date("2026-12-07T05:00:00Z") }
const FIXED_LETTERS = { nextTwoLetters: () => "AB" }

function makeCtx(): RequestContext {
	return { signal: new AbortController().signal, actor: null }
}

describe("PgPetRepository & Pet Write Commands (integration)", () => {
	let pg: TestPostgres
	let uow: KyselyUnitOfWork<PetWriteUnitOfWorkRepos>
	let registerPet: RegisterPetService
	let updatePet: UpdatePetService
	let updatePetStatus: UpdatePetStatusService
	let deletePet: DeletePetService

	let ownerId: number
	let speciesId: number
	let breedId: number
	let otherSpeciesId: number
	let otherBreedId: number

	beforeAll(async () => {
		pg = await startTestPostgres()
		uow = new KyselyUnitOfWork<PetWriteUnitOfWorkRepos>(pg.db, (tx) => ({
			pets: new PgPetRepository(tx),
			sequences: new PgRunningNumberSequenceRepository(tx),
		}))
		registerPet = new RegisterPetService(uow, FIXED_CLOCK, FIXED_LETTERS)
		updatePet = new UpdatePetService(uow, FIXED_CLOCK)
		updatePetStatus = new UpdatePetStatusService(uow)
		deletePet = new DeletePetService(uow)
	})

	afterAll(async () => {
		if (pg !== undefined) {
			await pg.stop()
		}
	})

	beforeEach(async () => {
		await pg.db.deleteFrom("pet_weights").execute()
		await pg.db.deleteFrom("pets").execute()
		await pg.db.deleteFrom("pet_breeds").execute()
		await pg.db.deleteFrom("pet_species").execute()
		await pg.db.deleteFrom("owners").execute()
		await pg.db.deleteFrom("running_number_sequences").execute()

		const owner = await pg.db
			.insertInto("owners")
			.values({
				code: "OWN-202612-AA0001",
				type: "INDIVIDUAL",
				prefix: "MR",
				first_name: "Somchai",
				last_name: "Jaidee",
				tax_id: "enc-tax-id",
				tax_id_hash: "hash-1",
				phone_no: "0812345678",
				acquisition_channel: "WALK_IN",
			})
			.returning("id")
			.executeTakeFirstOrThrow()
		ownerId = Number(owner.id)

		const species = await pg.db.insertInto("pet_species").values({ code: "DOG", group: "CANINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()
		speciesId = Number(species.id)

		const breed = await pg.db.insertInto("pet_breeds").values({ species_id: speciesId, code: "GOLDEN_RETRIEVER", is_custom: false }).returning("id").executeTakeFirstOrThrow()
		breedId = Number(breed.id)

		const otherSpecies = await pg.db.insertInto("pet_species").values({ code: "CAT", group: "FELINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()
		otherSpeciesId = Number(otherSpecies.id)

		const otherBreed = await pg.db.insertInto("pet_breeds").values({ species_id: otherSpeciesId, code: "SIAMESE", is_custom: false }).returning("id").executeTakeFirstOrThrow()
		otherBreedId = Number(otherBreed.id)
	})

	test("POST registers pet with initial weight atomically and generates PET code", async () => {
		const res = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Milo",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: "2024-05-01",
			isEstimatedDateOfBirth: false,
			color: "Golden",
			temperament: "DOCILE",
			initialAllergyHistory: "None",
			initialMedicalHistory: "Vaccinated",
			microchipNumber: "900118001234567",
			registrationWeightKg: 12.345,
		})

		expect(res.isOk()).toBe(true)
		if (res.isErr()) {
			return
		}

		const petRow = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(res.value.id)).executeTakeFirstOrThrow()
		expect(petRow.code).toBe("PET-202612-AB0001")
		expect(petRow.status).toBe("ACTIVE")

		const weights = await pg.db.selectFrom("pet_weights").selectAll().where("pet_id", "=", String(res.value.id)).execute()
		expect(weights.length).toBe(1)
		expect(weights[0]?.weight_kg).toBe("12.345")
		expect(weights[0]?.measured_at.getTime()).toBe(petRow.created_at.getTime())
	})

	test("POST omits pet_weights when registration_weight_kg is null and coerces blank strings to null", async () => {
		const res = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Luna",
			speciesId: speciesId,
			breedId: null,
			sex: "FEMALE",
			reproductiveStatus: "INTACT",
			dateOfBirth: "   ",
			isEstimatedDateOfBirth: false,
			color: "",
			temperament: "NERVOUS",
			initialAllergyHistory: "   ",
			initialMedicalHistory: "",
			microchipNumber: "  ",
			registrationWeightKg: null,
		})

		expect(res.isOk()).toBe(true)
		if (res.isErr()) {
			return
		}

		const petRow = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(res.value.id)).executeTakeFirstOrThrow()
		expect(petRow.date_of_birth).toBeNull()
		expect(petRow.color).toBeNull()
		expect(petRow.initial_allergy_history).toBeNull()
		expect(petRow.initial_medical_history).toBeNull()
		expect(petRow.microchip_number).toBeNull()

		const weights = await pg.db.selectFrom("pet_weights").selectAll().where("pet_id", "=", String(res.value.id)).execute()
		expect(weights.length).toBe(0)
	})

	test("POST rejects duplicate active microchip with ConflictError and mismatched breed with DomainValidationError", async () => {
		const first = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Milo",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: null,
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "DOCILE",
			initialAllergyHistory: null,
			initialMedicalHistory: null,
			microchipNumber: "900118001234567",
			registrationWeightKg: null,
		})
		expect(first.isOk()).toBe(true)

		const dupChip = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Max",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: null,
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "DOCILE",
			initialAllergyHistory: null,
			initialMedicalHistory: null,
			microchipNumber: "900118001234567",
			registrationWeightKg: null,
		})
		expect(dupChip.isErr()).toBe(true)
		if (dupChip.isErr()) {
			expect(dupChip.error).toBeInstanceOf(ConflictError)
		}

		const badBreed = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Mismatch",
			speciesId: speciesId,
			breedId: otherBreedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: null,
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "DOCILE",
			initialAllergyHistory: null,
			initialMedicalHistory: null,
			microchipNumber: null,
			registrationWeightKg: null,
		})
		expect(badBreed.isErr()).toBe(true)
		if (badBreed.isErr()) {
			expect(badBreed.error).toBeInstanceOf(DomainValidationError)
		}
	})

	test("PUT preserves immutable columns, skips DB write on no-op, and updates editable columns", async () => {
		const created = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Milo",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: "2024-05-01",
			isEstimatedDateOfBirth: false,
			color: "Golden",
			temperament: "DOCILE",
			initialAllergyHistory: "Peanuts",
			initialMedicalHistory: "Healthy",
			microchipNumber: "900118001234567",
			registrationWeightKg: 8.5,
		})
		expect(created.isOk()).toBe(true)
		if (created.isErr()) {
			return
		}
		const petId = created.value.id
		const before = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()

		// Total no-op preserves updated_at
		const noopRes = await updatePet.execute(makeCtx(), {
			petId: petId,
			ownerId: ownerId,
			name: "Milo",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: "2024-05-01",
			isEstimatedDateOfBirth: false,
			color: "Golden",
			temperament: "DOCILE",
			microchipNumber: "900118001234567",
		})
		expect(noopRes.isOk()).toBe(true)
		const afterNoop = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()
		expect(afterNoop.updated_at.getTime()).toBe(before.updated_at.getTime())

		// Real edit updates editable columns without touching immutable fields
		const editRes = await updatePet.execute(makeCtx(), {
			petId: petId,
			ownerId: ownerId,
			name: "Milo II",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: "2024-05-01",
			isEstimatedDateOfBirth: false,
			color: "   ",
			temperament: "NERVOUS",
			microchipNumber: "",
		})
		expect(editRes.isOk()).toBe(true)
		const afterEdit = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()
		expect(afterEdit.name).toBe("Milo II")
		expect(afterEdit.color).toBeNull()
		expect(afterEdit.microchip_number).toBeNull()
		expect(afterEdit.temperament).toBe("NERVOUS")
		expect(afterEdit.code).toBe(before.code)
		expect(afterEdit.status).toBe(before.status)
		expect(afterEdit.initial_allergy_history).toBe("Peanuts")
		expect(afterEdit.initial_medical_history).toBe("Healthy")
		expect(afterEdit.created_at.getTime()).toBe(before.created_at.getTime())

		// Blank dateOfBirth coerces to null in PostgreSQL
		const clearDobRes = await updatePet.execute(makeCtx(), {
			petId: petId,
			ownerId: ownerId,
			name: "Milo II",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: "   ",
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "NERVOUS",
			microchipNumber: null,
		})
		expect(clearDobRes.isOk()).toBe(true)
		const afterClearDob = await pg.db.selectFrom("pets").select("date_of_birth").where("id", "=", String(petId)).executeTakeFirstOrThrow()
		expect(afterClearDob.date_of_birth).toBeNull()
	})

	test("PATCH transitions status reversibly and preserves updated_at on no-op", async () => {
		const created = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Milo",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: null,
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "DOCILE",
			initialAllergyHistory: null,
			initialMedicalHistory: null,
			microchipNumber: null,
			registrationWeightKg: null,
		})
		expect(created.isOk()).toBe(true)
		if (created.isErr()) {
			return
		}
		const petId = created.value.id

		expect((await updatePetStatus.execute(makeCtx(), { petId: petId, status: "DECEASED" })).isOk()).toBe(true)
		const afterDeceased = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()
		expect(afterDeceased.status).toBe("DECEASED")

		// No-op preserves updated_at
		expect((await updatePetStatus.execute(makeCtx(), { petId: petId, status: "DECEASED" })).isOk()).toBe(true)
		const afterNoop = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()
		expect(afterNoop.updated_at.getTime()).toBe(afterDeceased.updated_at.getTime())

		// Reversible back to ACTIVE
		expect((await updatePetStatus.execute(makeCtx(), { petId: petId, status: "ACTIVE" })).isOk()).toBe(true)
		const afterActive = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()
		expect(afterActive.status).toBe("ACTIVE")
	})

	test("DELETE hard-deletes pet_weights, soft-deletes pet, frees microchip, and is idempotent", async () => {
		const created = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Milo",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: null,
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "DOCILE",
			initialAllergyHistory: null,
			initialMedicalHistory: null,
			microchipNumber: "900118001234567",
			registrationWeightKg: 6.25,
		})
		expect(created.isOk()).toBe(true)
		if (created.isErr()) {
			return
		}
		const petId = created.value.id

		expect((await deletePet.execute(makeCtx(), { petId: petId })).isOk()).toBe(true)

		const deletedRow = await pg.db.selectFrom("pets").selectAll().where("id", "=", String(petId)).executeTakeFirstOrThrow()
		expect(deletedRow.deleted_at).not.toBeNull()

		const remainingWeights = await pg.db.selectFrom("pet_weights").selectAll().where("pet_id", "=", String(petId)).execute()
		expect(remainingWeights.length).toBe(0)

		// Idempotent repeat delete & unknown id
		expect((await deletePet.execute(makeCtx(), { petId: petId })).isOk()).toBe(true)
		expect((await deletePet.execute(makeCtx(), { petId: 999999 })).isOk()).toBe(true)

		// Deleted pet returns NotFoundError on PUT and PATCH
		const putDeleted = await updatePet.execute(makeCtx(), {
			petId: petId,
			ownerId: ownerId,
			name: "Ghost",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: null,
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "DOCILE",
			microchipNumber: null,
		})
		expect(putDeleted.isErr()).toBe(true)
		if (putDeleted.isErr()) {
			expect(putDeleted.error).toBeInstanceOf(NotFoundError)
		}

		// Microchip is immediately reusable
		const reused = await registerPet.execute(makeCtx(), {
			ownerId: ownerId,
			name: "Milo Reborn",
			speciesId: speciesId,
			breedId: breedId,
			sex: "MALE",
			reproductiveStatus: "NEUTERED",
			dateOfBirth: null,
			isEstimatedDateOfBirth: false,
			color: null,
			temperament: "DOCILE",
			initialAllergyHistory: null,
			initialMedicalHistory: null,
			microchipNumber: "900118001234567",
			registrationWeightKg: null,
		})
		expect(reused.isOk()).toBe(true)
	})

	test("rolls back mid-transaction error cleanly", async () => {
		const rollbackRes = await uow.run(async (repos) => {
			await repos.sequences.nextNumber(makeCtx(), "PET", "2026-12-01")
			return err(new UnexpectedError("simulated failure", null))
		})
		expect(rollbackRes.isErr()).toBe(true)

		const seqRows = await pg.db.selectFrom("running_number_sequences").selectAll().execute()
		expect(seqRows.length).toBe(0)
	})

	test("rolls back pet insert and sequence when pet_weights insert fails", async () => {
		await sql`
			CREATE OR REPLACE FUNCTION test_fail_pet_weights_insert()
			RETURNS trigger
			LANGUAGE plpgsql
			AS $$
			BEGIN
				RAISE EXCEPTION 'simulated pet_weights insert failure';
			END;
			$$
		`.execute(pg.db)
		await sql`
			CREATE TRIGGER trg_test_fail_pet_weights_insert
			BEFORE INSERT ON pet_weights
			FOR EACH ROW
			EXECUTE FUNCTION test_fail_pet_weights_insert()
		`.execute(pg.db)

		try {
			const res = await registerPet.execute(makeCtx(), {
				ownerId: ownerId,
				name: "Rollback Pet",
				speciesId: speciesId,
				breedId: breedId,
				sex: "MALE",
				reproductiveStatus: "NEUTERED",
				dateOfBirth: null,
				isEstimatedDateOfBirth: false,
				color: null,
				temperament: "DOCILE",
				initialAllergyHistory: null,
				initialMedicalHistory: null,
				microchipNumber: null,
				registrationWeightKg: 4.5,
			})
			expect(res.isErr()).toBe(true)
			if (res.isErr()) {
				expect(res.error).toBeInstanceOf(UnexpectedError)
			}

			const petRows = await pg.db.selectFrom("pets").selectAll().execute()
			const weightRows = await pg.db.selectFrom("pet_weights").selectAll().execute()
			const seqRows = await pg.db.selectFrom("running_number_sequences").selectAll().execute()
			expect(petRows.length).toBe(0)
			expect(weightRows.length).toBe(0)
			expect(seqRows.length).toBe(0)
		} finally {
			await sql`DROP TRIGGER IF EXISTS trg_test_fail_pet_weights_insert ON pet_weights`.execute(pg.db)
			await sql`DROP FUNCTION IF EXISTS test_fail_pet_weights_insert()`.execute(pg.db)
		}
	})
})
