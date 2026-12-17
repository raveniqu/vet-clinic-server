import { describe, expect, mock, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetReadRepository } from "src/module/pet/use-case/query/pet-read.repo"
import { GetPetStatisticsService } from "./get-pet-statistics.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-aborted")
	}
	return { signal: controller.signal, actor: null }
}

describe("GetPetStatisticsService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns aggregate pet statistics from repository", async () => {
				const getStatistics = mock(async () => ok({ totalPets: 12, totalDogs: 7, totalCats: 4 }))
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: getStatistics,
					findActiveById: mock(async () => ok(null)),
				}
				const service = new GetPetStatisticsService(repo)

				const result = await service.execute(makeCtx())

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({
						totalPets: 12,
						totalDogs: 7,
						totalCats: 4,
					})
				}
				expect(getStatistics).toHaveBeenCalledTimes(1)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before querying repository when signal is already aborted", async () => {
				const getStatistics = mock(async () => ok({ totalPets: 0, totalDogs: 0, totalCats: 0 }))
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: getStatistics,
					findActiveById: mock(async () => ok(null)),
				}
				const service = new GetPetStatisticsService(repo)

				const result = await service.execute(makeCtx(true))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(getStatistics).toHaveBeenCalledTimes(0)
			})

			test("propagates UnexpectedError from repository", async () => {
				const repo: PetReadRepository = {
					listActive: mock(async () => ok({ totalItems: 0, items: [] })),
					getStatistics: mock(async () => err(new UnexpectedError("DB down", null))),
					findActiveById: mock(async () => ok(null)),
				}
				const service = new GetPetStatisticsService(repo)

				const result = await service.execute(makeCtx())

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
