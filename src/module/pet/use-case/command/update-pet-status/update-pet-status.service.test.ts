import { describe, expect, mock, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { PetDbSnapshot } from "src/module/pet/domain/pet.domain"
import type { PetRepository, PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"
import { UpdatePetStatusService } from "./update-pet-status.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-gone")
	}
	return { signal: controller.signal, actor: null }
}

function makeSnapshot(status: PetDbSnapshot["status"] = "ACTIVE"): PetDbSnapshot {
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
		initialAllergyHistory: null,
		initialMedicalHistory: null,
		microchipNumber: null,
		status: status,
	}
}

function makeFakeRepos(overrides: Partial<PetRepository> = {}) {
	const applyStatusUpdateSpy = mock(async () => ok(undefined) as Result<void, UnexpectedError>)
	const pets: PetRepository = {
		lockActiveOwnerForKeyShare: async () => ok(true),
		verifySpeciesAndBreed: async () => ok({ speciesExists: true, breedMatchesSpecies: true }),
		create: async () => ok(1),
		findActiveForUpdate: async () => ok(makeSnapshot()),
		applyProfileUpdate: async () => ok(undefined),
		applyStatusUpdate: applyStatusUpdateSpy,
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
	return { uow: uow, uowRunSpy: uowRunSpy, applyStatusUpdateSpy: applyStatusUpdateSpy }
}

describe("UpdatePetStatusService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("updates status reversibly across states", async () => {
				const { uow, applyStatusUpdateSpy } = makeFakeRepos({
					findActiveForUpdate: async () => ok(makeSnapshot("DECEASED")),
				})
				const service = new UpdatePetStatusService(uow)

				const res = await service.execute(makeCtx(), { petId: 5, status: "ACTIVE" })

				expect(res.isOk()).toBe(true)
				expect(applyStatusUpdateSpy).toHaveBeenCalledWith(expect.anything(), 5, "ACTIVE")
			})

			test("skips DB write when status is unchanged", async () => {
				const { uow, applyStatusUpdateSpy } = makeFakeRepos({
					findActiveForUpdate: async () => ok(makeSnapshot("LOST")),
				})
				const service = new UpdatePetStatusService(uow)

				const res = await service.execute(makeCtx(), { petId: 5, status: "LOST" })

				expect(res.isOk()).toBe(true)
				expect(applyStatusUpdateSpy).not.toHaveBeenCalled()
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when pet is missing or deleted", async () => {
				const { uow } = makeFakeRepos({ findActiveForUpdate: async () => ok(null) })
				const service = new UpdatePetStatusService(uow)

				const res = await service.execute(makeCtx(), { petId: 999, status: "INACTIVE" })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(NotFoundError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when aborted", async () => {
				const { uow, uowRunSpy } = makeFakeRepos()
				const service = new UpdatePetStatusService(uow)

				const res = await service.execute(makeCtx(true), { petId: 5, status: "INACTIVE" })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(uowRunSpy).not.toHaveBeenCalled()
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeRepos({
					applyStatusUpdate: async () => err(new UnexpectedError("DB down", null)),
				})
				const service = new UpdatePetStatusService(uow)

				const res = await service.execute(makeCtx(), { petId: 5, status: "INACTIVE" })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
