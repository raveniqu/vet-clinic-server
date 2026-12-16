import { describe, expect, mock, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetListItemRecord, PetReadRepository } from "src/module/pet/use-case/query/pet-read.repo"
import { ListPetsService } from "./list-pets.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-aborted")
	}
	return { signal: controller.signal, actor: null }
}

function makePetListItem(id: number): PetListItemRecord {
	return {
		id: id,
		petName: `Pet ${id}`,
		petCode: `PET-202612-AB${String(id).padStart(4, "0")}`,
		speciesCode: "DOG",
		breedCode: "Poodle",
		dateOfBirth: "2023-01-15",
		isEstimatedDateOfBirth: false,
		latestWeightKg: 5.25,
		reproductiveStatus: "NEUTERED",
		status: "ACTIVE",
		createdAt: "2026-12-01T00:00:00.000Z",
		owner: {
			id: 10,
			prefix: "MR",
			firstName: "Somchai",
			lastName: "Jaidee",
			phoneNo: "0812345678",
		},
	}
}

describe("ListPetsService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns paginated list with computed pagination metadata", async () => {
				const listActive = mock(async () =>
					ok({
						totalItems: 45,
						items: [makePetListItem(2), makePetListItem(1)],
					})
				)
				const repo: PetReadRepository = {
					listActive: listActive,
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: mock(async () => ok(null)),
				}
				const service = new ListPetsService(repo)

				const result = await service.execute(makeCtx(), {
					page: 2,
					limit: 20,
					search: "milo",
					ownerId: 10,
					sort: "id:desc",
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({
						page: 2,
						limit: 20,
						totalItems: 45,
						totalPages: 3,
						hasNext: true,
						hasPrev: true,
						items: [makePetListItem(2), makePetListItem(1)],
					})
				}
				expect(listActive).toHaveBeenCalledTimes(1)
			})

			test("returns empty list and zero totalPages when totalItems is 0", async () => {
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: mock(async () => ok(null)),
				}
				const service = new ListPetsService(repo)

				const result = await service.execute(makeCtx(), {
					page: 1,
					limit: 20,
					search: null,
					ownerId: null,
					sort: "id:desc",
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({
						page: 1,
						limit: 20,
						totalItems: 0,
						totalPages: 0,
						hasNext: false,
						hasPrev: false,
						items: [],
					})
				}
			})

			test("sets hasPrev to false when requested page exceeds totalPages", async () => {
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 15, items: [] })),
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: mock(async () => ok(null)),
				}
				const service = new ListPetsService(repo)

				const result = await service.execute(makeCtx(), {
					page: 5,
					limit: 10,
					search: null,
					ownerId: null,
					sort: "id:asc",
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.totalPages).toBe(2)
					expect(result.value.hasNext).toBe(false)
					expect(result.value.hasPrev).toBe(false)
					expect(result.value.items).toEqual([])
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before querying repository when signal is already aborted", async () => {
				const listActive = mock(async () => ok({ totalItems: 0, items: [] }))
				const repo: PetReadRepository = {
					listActive: listActive,
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: mock(async () => ok(null)),
				}
				const service = new ListPetsService(repo)

				const result = await service.execute(makeCtx(true), {
					page: 1,
					limit: 20,
					search: null,
					ownerId: null,
					sort: "id:desc",
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(listActive).toHaveBeenCalledTimes(0)
			})

			test("propagates UnexpectedError from repository", async () => {
				const repo: PetReadRepository = {
					listActive: mock(async () => err(new UnexpectedError("DB down", null))),
					getStatistics: mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
					findActiveById: mock(async () => ok(null)),
				}
				const service = new ListPetsService(repo)

				const result = await service.execute(makeCtx(), {
					page: 1,
					limit: 20,
					search: null,
					ownerId: null,
					sort: "id:desc",
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
