import { describe, expect, mock, test } from "bun:test"
import { err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetDetailRecord, PetReadRepository } from "src/module/pet/use-case/query/pet-read.repo"
import { GetPetByIdService } from "./get-pet-by-id.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-aborted")
	}
	return { signal: controller.signal, actor: null }
}

function makePetDetail(id: number): PetDetailRecord {
	return {
		id: id,
		petName: "Milo",
		petCode: "PET-202612-AB0001",
		speciesId: 1,
		speciesCode: "DOG",
		speciesGroup: "CANINE",
		breedId: 2,
		breedCode: "Poodle",
		sex: "MALE",
		dateOfBirth: "2023-05-01",
		isEstimatedDateOfBirth: false,
		reproductiveStatus: "NEUTERED",
		color: "Brown",
		temperament: "DOCILE",
		status: "ACTIVE",
		microchipNumber: "123456789012345",
		initialAllergyHistory: "None",
		initialMedicalHistory: "Healthy",
		registrationWeightKg: 4.5,
		latestWeightKg: 5.25,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-02T00:00:00.000Z",
		owner: {
			id: 10,
			type: "INDIVIDUAL",
			prefix: "MR",
			firstName: "Somchai",
			lastName: "Jaidee",
			ownerCode: "OWN-202612-AB0001",
			phoneNo: "0812345678",
			lineId: "somchai.line",
			email: "somchai@example.com",
			residentialAddress: {
				id: 100,
				addressLine: "123 Sukhumvit",
				subdistrict: "Khlong Toei",
				district: "Khlong Toei",
				province: "Bangkok",
				postalCode: "10110",
			},
		},
	}
}

describe("GetPetByIdService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns pet detail when pet exists", async () => {
				const detail = makePetDetail(7)
				const findActiveById = mock(async () => ok(detail))
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: findActiveById,
				}
				const service = new GetPetByIdService(repo)

				const result = await service.execute(makeCtx(), { petId: 7 })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual(detail)
				}
				expect(findActiveById).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when repository returns null", async () => {
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: mock(async () => ok(null)),
				}
				const service = new GetPetByIdService(repo)

				const result = await service.execute(makeCtx(), { petId: 999 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
					expect(result.error.message).toBe("Pet not found.")
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before querying repository when signal is already aborted", async () => {
				const findActiveById = mock(async () => ok(null))
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: findActiveById,
				}
				const service = new GetPetByIdService(repo)

				const result = await service.execute(makeCtx(true), { petId: 7 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(findActiveById).toHaveBeenCalledTimes(0)
			})

			test("propagates UnexpectedError from repository", async () => {
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: mock(async () => err(new UnexpectedError("DB down", null))),
				}
				const service = new GetPetByIdService(repo)

				const result = await service.execute(makeCtx(), { petId: 7 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
