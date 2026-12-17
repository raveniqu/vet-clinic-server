import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetBreed } from "src/module/pet/domain/pet-species.domain"
import type { PetSpeciesRepository } from "src/module/pet/domain/pet-species.repo"
import { CreatePetBreedService } from "./create-pet-breed.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-disconnected")
	}
	return { signal: controller.signal, actor: null }
}

describe("CreatePetBreedService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("creates trimmed custom breed when species exists", async () => {
				const captured: PetBreed[] = []
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return ok(1)
					},
					async speciesExists(_ctx, speciesId) {
						return ok(speciesId === 3)
					},
					async createBreed(_ctx, breed) {
						captured.push(breed)
						return ok(42)
					},
				}

				const service = new CreatePetBreedService(repo)
				const result = await service.execute(makeCtx(false), { speciesId: 3, breedCode: "  Mixed Breed  " })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({ id: 42 })
				}
				expect(captured.length).toBe(1)
				expect(captured[0]?.speciesId).toBe(3)
				expect(captured[0]?.code).toBe("Mixed Breed")
				expect(captured[0]?.isCustom).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("returns DomainValidationError on blank breedCode", async () => {
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return ok(1)
					},
					async speciesExists() {
						return ok(true)
					},
					async createBreed() {
						return ok(1)
					},
				}

				const service = new CreatePetBreedService(repo)
				const result = await service.execute(makeCtx(false), { speciesId: 1, breedCode: "   " })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("returns NotFoundError when species does not exist", async () => {
				let createCalled = false
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return ok(1)
					},
					async speciesExists() {
						return ok(false)
					},
					async createBreed() {
						createCalled = true
						return ok(1)
					},
				}

				const service = new CreatePetBreedService(repo)
				const result = await service.execute(makeCtx(false), { speciesId: 999, breedCode: "Poodle" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
				}
				expect(createCalled).toBe(false)
			})

			test("propagates ConflictError on duplicate breed within same species", async () => {
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return ok(1)
					},
					async speciesExists() {
						return ok(true)
					},
					async createBreed() {
						return err(new ConflictError("Duplicate breed", "uq_pet_breeds_species_code"))
					},
				}

				const service = new CreatePetBreedService(repo)
				const result = await service.execute(makeCtx(false), { speciesId: 1, breedCode: "Poodle" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(ConflictError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is aborted", async () => {
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return ok(1)
					},
					async speciesExists() {
						return ok(true)
					},
					async createBreed() {
						return ok(1)
					},
				}

				const service = new CreatePetBreedService(repo)
				const result = await service.execute(makeCtx(true), { speciesId: 1, breedCode: "Poodle" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("propagates UnexpectedError from speciesExists", async () => {
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return ok(1)
					},
					async speciesExists() {
						return err(new UnexpectedError("db failure", null))
					},
					async createBreed() {
						return ok(1)
					},
				}

				const service = new CreatePetBreedService(repo)
				const result = await service.execute(makeCtx(false), { speciesId: 1, breedCode: "Poodle" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
