import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetSpeciesReadRepository } from "src/module/pet/use-case/query/pet-species-read.repo"
import { ListPetSpeciesService } from "./list-pet-species.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-disconnected")
	}
	return { signal: controller.signal, actor: null }
}

describe("ListPetSpeciesService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns species list from read repository", async () => {
				const createdAt = new Date("2026-01-01T00:00:00.000Z")
				const readRepo: PetSpeciesReadRepository = {
					async listSpecies() {
						return ok([{ id: 1, code: "DOG", createdAt: createdAt }])
					},
					async listBreedsBySpeciesId() {
						return ok([])
					},
				}

				const service = new ListPetSpeciesService(readRepo)
				const result = await service.execute(makeCtx(false))

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.species).toEqual([{ id: 1, code: "DOG", createdAt: createdAt }])
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is aborted", async () => {
				const readRepo: PetSpeciesReadRepository = {
					async listSpecies() {
						return ok([])
					},
					async listBreedsBySpeciesId() {
						return ok([])
					},
				}

				const service = new ListPetSpeciesService(readRepo)
				const result = await service.execute(makeCtx(true))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("propagates UnexpectedError from read repository", async () => {
				const readRepo: PetSpeciesReadRepository = {
					async listSpecies() {
						return err(new UnexpectedError("read failed", null))
					},
					async listBreedsBySpeciesId() {
						return ok([])
					},
				}

				const service = new ListPetSpeciesService(readRepo)
				const result = await service.execute(makeCtx(false))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
