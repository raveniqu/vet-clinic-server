import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetSpeciesReadRepository } from "src/module/pet/use-case/query/pet-species-read.repo"
import { ListPetBreedsService } from "./list-pet-breeds.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-disconnected")
	}
	return { signal: controller.signal, actor: null }
}

describe("ListPetBreedsService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns breeds for existing species", async () => {
				const createdAt = new Date("2026-01-01T00:00:00.000Z")
				const readRepo: PetSpeciesReadRepository = {
					async listSpecies() {
						return ok([])
					},
					async listBreedsBySpeciesId(_ctx, speciesId) {
						if (speciesId === 1) {
							return ok([{ id: 10, code: "Poodle", createdAt: createdAt }])
						}
						return ok(null)
					},
				}

				const service = new ListPetBreedsService(readRepo)
				const result = await service.execute(makeCtx(false), { speciesId: 1 })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.breeds).toEqual([{ id: 10, code: "Poodle", createdAt: createdAt }])
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when species does not exist", async () => {
				const readRepo: PetSpeciesReadRepository = {
					async listSpecies() {
						return ok([])
					},
					async listBreedsBySpeciesId() {
						return ok(null)
					},
				}

				const service = new ListPetBreedsService(readRepo)
				const result = await service.execute(makeCtx(false), { speciesId: 999 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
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

				const service = new ListPetBreedsService(readRepo)
				const result = await service.execute(makeCtx(true), { speciesId: 1 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("propagates UnexpectedError from read repository", async () => {
				const readRepo: PetSpeciesReadRepository = {
					async listSpecies() {
						return ok([])
					},
					async listBreedsBySpeciesId() {
						return err(new UnexpectedError("read failed", null))
					},
				}

				const service = new ListPetBreedsService(readRepo)
				const result = await service.execute(makeCtx(false), { speciesId: 1 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
