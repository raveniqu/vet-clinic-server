import { describe, expect, mock, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { PetRepository, PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"
import { type RegisterPetRequest, RegisterPetService } from "./register-pet.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-gone")
	}
	return { signal: controller.signal, actor: null }
}

function makeReq(overrides: Partial<RegisterPetRequest> = {}): RegisterPetRequest {
	return {
		ownerId: 10,
		name: "Milo",
		speciesId: 1,
		breedId: 2,
		sex: "MALE",
		reproductiveStatus: "NEUTERED",
		dateOfBirth: "2024-05-01",
		isEstimatedDateOfBirth: false,
		color: "Golden",
		temperament: "DOCILE",
		initialAllergyHistory: null,
		initialMedicalHistory: null,
		microchipNumber: "900118001234567",
		registrationWeightKg: 5.5,
		...overrides,
	}
}

function makeFakeRepos(overrides: Partial<PetRepository> = {}) {
	const createSpy = mock(async () => ok(42) as Result<number, ConflictError | UnexpectedError>)
	const nextNumberSpy = mock(async () => ok(7) as Result<number, UnexpectedError>)
	const pets: PetRepository = {
		lockActiveOwnerForKeyShare: async () => ok(true),
		verifySpeciesAndBreed: async () => ok({ speciesExists: true, breedMatchesSpecies: true }),
		create: createSpy,
		findActiveForUpdate: async () => ok(null),
		applyProfileUpdate: async () => ok(undefined),
		applyStatusUpdate: async () => ok(undefined),
		softDeleteActive: async () => ok(false),
		...overrides,
	}
	const repos: PetWriteUnitOfWorkRepos = {
		pets: pets,
		sequences: { nextNumber: nextNumberSpy },
	}
	const uowRunSpy = mock(async <T, E>(work: (r: PetWriteUnitOfWorkRepos) => Promise<Result<T, E>>) => work(repos))
	const uow: UnitOfWork<PetWriteUnitOfWorkRepos> = {
		run: uowRunSpy as UnitOfWork<PetWriteUnitOfWorkRepos>["run"],
	}
	return { uow: uow, uowRunSpy: uowRunSpy, createSpy: createSpy, nextNumberSpy: nextNumberSpy }
}

const FIXED_CLOCK = { now: () => new Date("2026-12-07T05:00:00Z") }
const FIXED_LETTERS = { nextTwoLetters: () => "QZ" }

describe("RegisterPetService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("generates PET-YYYYMM-XXNNNN code in Asia/Bangkok and returns created id", async () => {
				const { uow, createSpy, nextNumberSpy } = makeFakeRepos()
				const service = new RegisterPetService(uow, FIXED_CLOCK, FIXED_LETTERS)

				const res = await service.execute(makeCtx(), makeReq())

				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value).toEqual({ id: 42 })
				}
				expect(nextNumberSpy).toHaveBeenCalledWith(expect.anything(), "PET", "2026-12-01")
				expect(createSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), "PET-202612-QZ0007")
			})
		})

		describe("Unhappy cases", () => {
			test("fails fast with DomainValidationError before opening UoW", async () => {
				const { uow, uowRunSpy } = makeFakeRepos()
				const service = new RegisterPetService(uow, FIXED_CLOCK, FIXED_LETTERS)

				const res = await service.execute(makeCtx(), makeReq({ name: "   " }))

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(DomainValidationError)
				}
				expect(uowRunSpy).not.toHaveBeenCalled()
			})

			test("returns DomainValidationError when active owner is missing", async () => {
				const { uow } = makeFakeRepos({ lockActiveOwnerForKeyShare: async () => ok(false) })
				const service = new RegisterPetService(uow, FIXED_CLOCK, FIXED_LETTERS)

				const res = await service.execute(makeCtx(), makeReq())

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("returns DomainValidationError when species is missing or breed mismatches species", async () => {
				const missingSpecies = new RegisterPetService(
					makeFakeRepos({ verifySpeciesAndBreed: async () => ok({ speciesExists: false, breedMatchesSpecies: false }) }).uow,
					FIXED_CLOCK,
					FIXED_LETTERS
				)
				const mismatchedBreed = new RegisterPetService(
					makeFakeRepos({ verifySpeciesAndBreed: async () => ok({ speciesExists: true, breedMatchesSpecies: false }) }).uow,
					FIXED_CLOCK,
					FIXED_LETTERS
				)

				expect((await missingSpecies.execute(makeCtx(), makeReq())).isErr()).toBe(true)
				expect((await mismatchedBreed.execute(makeCtx(), makeReq())).isErr()).toBe(true)
			})

			test("propagates ConflictError on duplicate active microchip", async () => {
				const { uow } = makeFakeRepos({
					create: async () => err(new ConflictError("Duplicate microchip", "uq_pets_microchip_number")),
				})
				const service = new RegisterPetService(uow, FIXED_CLOCK, FIXED_LETTERS)

				const res = await service.execute(makeCtx(), makeReq())

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(ConflictError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when aborted", async () => {
				const { uow, uowRunSpy } = makeFakeRepos()
				const service = new RegisterPetService(uow, FIXED_CLOCK, FIXED_LETTERS)

				const res = await service.execute(makeCtx(true), makeReq())

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(uowRunSpy).not.toHaveBeenCalled()
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeRepos({
					create: async () => err(new UnexpectedError("DB down", null)),
				})
				const service = new RegisterPetService(uow, FIXED_CLOCK, FIXED_LETTERS)

				const res = await service.execute(makeCtx(), makeReq())

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
