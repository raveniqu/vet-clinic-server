import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetWeightItemRecord, PetWeightReadRepository } from "src/module/pet/use-case/query/pet-weight-read.repo"
import { ListPetWeightsService } from "./list-pet-weights.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client disconnected")
	}
	return { signal: controller.signal, actor: null }
}

describe("ListPetWeightsService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns weights from read repository", async () => {
				const items: readonly PetWeightItemRecord[] = [
					{
						id: 2,
						weightKg: 4.5,
						measuredAt: "2026-12-07T08:00:00.000Z",
						createdAt: "2026-12-07T08:00:00.000Z",
					},
				]
				const repo: PetWeightReadRepository = {
					async listByPetId() {
						return ok(items)
					},
				}
				const service = new ListPetWeightsService(repo)

				const result = await service.execute(makeCtx(), { petId: 10 })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({ weights: items })
				}
			})

			test("returns empty array when active pet has no weight records", async () => {
				const repo: PetWeightReadRepository = {
					async listByPetId() {
						return ok([])
					},
				}
				const service = new ListPetWeightsService(repo)

				const result = await service.execute(makeCtx(), { petId: 10 })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({ weights: [] })
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when read repository returns null", async () => {
				const repo: PetWeightReadRepository = {
					async listByPetId() {
						return ok(null)
					},
				}
				const service = new ListPetWeightsService(repo)

				const result = await service.execute(makeCtx(), { petId: 999 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is already aborted", async () => {
				let repoCalls = 0
				const repo: PetWeightReadRepository = {
					async listByPetId() {
						repoCalls += 1
						return ok([])
					},
				}
				const service = new ListPetWeightsService(repo)

				const result = await service.execute(makeCtx(true), { petId: 10 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(repoCalls).toBe(0)
			})

			test("propagates UnexpectedError from read repository", async () => {
				const repo: PetWeightReadRepository = {
					async listByPetId() {
						return err(new UnexpectedError("read failed", null))
					},
				}
				const service = new ListPetWeightsService(repo)

				const result = await service.execute(makeCtx(), { petId: 10 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
