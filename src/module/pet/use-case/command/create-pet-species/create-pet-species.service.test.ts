import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetSpecies } from "src/module/pet/domain/pet-species.domain"
import type { PetSpeciesRepository } from "src/module/pet/domain/pet-species.repo"
import { CreatePetSpeciesService } from "./create-pet-species.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-disconnected")
	}
	return { signal: controller.signal, actor: null }
}

describe("CreatePetSpeciesService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("creates trimmed custom exotic species and returns id", async () => {
				const captured: PetSpecies[] = []
				const repo: PetSpeciesRepository = {
					async createSpecies(_ctx, species) {
						captured.push(species)
						return ok(10)
					},
					async speciesExists() {
						return ok(true)
					},
					async createBreed() {
						return ok(1)
					},
				}

				const service = new CreatePetSpeciesService(repo)
				const result = await service.execute(makeCtx(false), { speciesCode: "  Hedgehog  " })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({ id: 10 })
				}
				expect(captured.length).toBe(1)
				expect(captured[0]?.code).toBe("Hedgehog")
				expect(captured[0]?.group).toBe("EXOTIC")
				expect(captured[0]?.isCustom).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("returns DomainValidationError on blank speciesCode without calling repo", async () => {
				let called = false
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						called = true
						return ok(1)
					},
					async speciesExists() {
						return ok(true)
					},
					async createBreed() {
						return ok(1)
					},
				}

				const service = new CreatePetSpeciesService(repo)
				const result = await service.execute(makeCtx(false), { speciesCode: "   " })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
				expect(called).toBe(false)
			})

			test("propagates ConflictError on duplicate species_code", async () => {
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return err(new ConflictError("Duplicate species", "uq_pet_species_code_lower"))
					},
					async speciesExists() {
						return ok(true)
					},
					async createBreed() {
						return ok(1)
					},
				}

				const service = new CreatePetSpeciesService(repo)
				const result = await service.execute(makeCtx(false), { speciesCode: "Dog" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(ConflictError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is already aborted", async () => {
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

				const service = new CreatePetSpeciesService(repo)
				const result = await service.execute(makeCtx(true), { speciesCode: "Rabbit" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("propagates UnexpectedError from repository", async () => {
				const repo: PetSpeciesRepository = {
					async createSpecies() {
						return err(new UnexpectedError("db down", null))
					},
					async speciesExists() {
						return ok(true)
					},
					async createBreed() {
						return ok(1)
					},
				}

				const service = new CreatePetSpeciesService(repo)
				const result = await service.execute(makeCtx(false), { speciesCode: "Rabbit" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
