import { describe, expect, mock, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { PetDbSnapshot } from "src/module/pet/domain/pet.domain"
import type { PetRepository, PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"
import { type UpdatePetRequest, UpdatePetService } from "./update-pet.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-gone")
	}
	return { signal: controller.signal, actor: null }
}

function makeSnapshot(overrides: Partial<PetDbSnapshot> = {}): PetDbSnapshot {
	return {
		id: 5,
		code: "PET-202612-AB0001",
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
		initialAllergyHistory: "None",
		initialMedicalHistory: "Vaccinated",
		microchipNumber: "900118001234567",
		status: "ACTIVE",
		...overrides,
	}
}

function makeReq(overrides: Partial<UpdatePetRequest> = {}): UpdatePetRequest {
	return {
		petId: 5,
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
		microchipNumber: "900118001234567",
		...overrides,
	}
}

function makeFakeRepos(overrides: Partial<PetRepository> = {}) {
	const applyProfileUpdateSpy = mock(async () => ok(undefined) as Result<void, ConflictError | UnexpectedError>)
	const pets: PetRepository = {
		lockActiveOwnerForKeyShare: async () => ok(true),
		verifySpeciesAndBreed: async () => ok({ speciesExists: true, breedMatchesSpecies: true }),
		create: async () => ok(1),
		findActiveForUpdate: async () => ok(makeSnapshot()),
		applyProfileUpdate: applyProfileUpdateSpy,
		applyStatusUpdate: async () => ok(undefined),
		softDeleteActive: async () => ok(false),
		...overrides,
	}
	const repos: PetWriteUnitOfWorkRepos = {
		pets: pets,
		sequences: { nextNumber: async () => ok(1) },
	}
	const uowRunSpy = mock(async <T, E>(work: (r: PetWriteUnitOfWorkRepos) => Promise<Result<T, E>>) => work(repos))
	const uow: UnitOfWork<PetWriteUnitOfWorkRepos> = {
		run: uowRunSpy as UnitOfWork<PetWriteUnitOfWorkRepos>["run"],
	}
	return { uow: uow, uowRunSpy: uowRunSpy, applyProfileUpdateSpy: applyProfileUpdateSpy }
}

const FIXED_CLOCK = { now: () => new Date("2026-12-07T05:00:00Z") }

describe("UpdatePetService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("applies profile changes when editable fields differ", async () => {
				const { uow, applyProfileUpdateSpy } = makeFakeRepos()
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(), makeReq({ name: "Milo Updated" }))

				expect(res.isOk()).toBe(true)
				expect(applyProfileUpdateSpy).toHaveBeenCalledTimes(1)
			})

			test("skips DB write on total no-op", async () => {
				const { uow, applyProfileUpdateSpy } = makeFakeRepos()
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(), makeReq())

				expect(res.isOk()).toBe(true)
				expect(applyProfileUpdateSpy).not.toHaveBeenCalled()
			})

			test("allows updating non-ACTIVE (e.g. DECEASED) non-deleted pets", async () => {
				const { uow, applyProfileUpdateSpy } = makeFakeRepos({
					findActiveForUpdate: async () => ok(makeSnapshot({ status: "DECEASED" })),
				})
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(), makeReq({ color: "White" }))

				expect(res.isOk()).toBe(true)
				expect(applyProfileUpdateSpy).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("fails fast with DomainValidationError before opening UoW", async () => {
				const { uow, uowRunSpy } = makeFakeRepos()
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(), makeReq({ name: "" }))

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(DomainValidationError)
				}
				expect(uowRunSpy).not.toHaveBeenCalled()
			})

			test("returns NotFoundError when pet is missing or soft-deleted", async () => {
				const { uow } = makeFakeRepos({ findActiveForUpdate: async () => ok(null) })
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(), makeReq())

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(NotFoundError)
				}
			})

			test("returns DomainValidationError when target owner or species/breed is invalid", async () => {
				const noOwner = new UpdatePetService(makeFakeRepos({ lockActiveOwnerForKeyShare: async () => ok(false) }).uow, FIXED_CLOCK)
				const badBreed = new UpdatePetService(
					makeFakeRepos({ verifySpeciesAndBreed: async () => ok({ speciesExists: true, breedMatchesSpecies: false }) }).uow,
					FIXED_CLOCK
				)

				expect((await noOwner.execute(makeCtx(), makeReq())).isErr()).toBe(true)
				expect((await badBreed.execute(makeCtx(), makeReq())).isErr()).toBe(true)
			})

			test("propagates ConflictError on duplicate active microchip", async () => {
				const { uow } = makeFakeRepos({
					applyProfileUpdate: async () => err(new ConflictError("Duplicate microchip", "uq_pets_microchip_number")),
				})
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(), makeReq({ microchipNumber: "900118009999999" }))

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(ConflictError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when aborted", async () => {
				const { uow, uowRunSpy } = makeFakeRepos()
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(true), makeReq())

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(uowRunSpy).not.toHaveBeenCalled()
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeRepos({
					findActiveForUpdate: async () => err(new UnexpectedError("DB down", null)),
				})
				const service = new UpdatePetService(uow, FIXED_CLOCK)

				const res = await service.execute(makeCtx(), makeReq())

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
