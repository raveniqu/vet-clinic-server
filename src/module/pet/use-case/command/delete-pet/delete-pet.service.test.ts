import { describe, expect, mock, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { PetRepository, PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"
import { DeletePetService } from "./delete-pet.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-gone")
	}
	return { signal: controller.signal, actor: null }
}

function makeFakeRepos(softDeleteResult: Result<boolean, UnexpectedError>) {
	const softDeleteSpy = mock(async () => softDeleteResult)
	const pets: PetRepository = {
		lockActiveOwnerForKeyShare: async () => ok(true),
		verifySpeciesAndBreed: async () => ok({ speciesExists: true, breedMatchesSpecies: true }),
		create: async () => ok(1),
		findActiveForUpdate: async () => ok(null),
		applyProfileUpdate: async () => ok(undefined),
		applyStatusUpdate: async () => ok(undefined),
		softDeleteActive: softDeleteSpy,
	}
	const repos: PetWriteUnitOfWorkRepos = {
		pets: pets,
		sequences: { nextNumber: async () => ok(1) },
	}
	const uowRunSpy = mock(async <T, E>(work: (r: PetWriteUnitOfWorkRepos) => Promise<Result<T, E>>) => work(repos))
	const uow: UnitOfWork<PetWriteUnitOfWorkRepos> = {
		run: uowRunSpy as UnitOfWork<PetWriteUnitOfWorkRepos>["run"],
	}
	return { uow: uow, uowRunSpy: uowRunSpy, softDeleteSpy: softDeleteSpy }
}

describe("DeletePetService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("soft-deletes active pet and returns ok", async () => {
				const { uow, softDeleteSpy } = makeFakeRepos(ok(true))
				const service = new DeletePetService(uow)

				const res = await service.execute(makeCtx(), { petId: 5 })

				expect(res.isOk()).toBe(true)
				expect(softDeleteSpy).toHaveBeenCalledWith(expect.anything(), 5)
			})

			test("returns idempotent ok when pet is unknown or already deleted", async () => {
				const { uow } = makeFakeRepos(ok(false))
				const service = new DeletePetService(uow)

				const res = await service.execute(makeCtx(), { petId: 999 })

				expect(res.isOk()).toBe(true)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when aborted", async () => {
				const { uow, uowRunSpy } = makeFakeRepos(ok(true))
				const service = new DeletePetService(uow)

				const res = await service.execute(makeCtx(true), { petId: 5 })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(uowRunSpy).not.toHaveBeenCalled()
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeRepos(err(new UnexpectedError("DB down", null)))
				const service = new DeletePetService(uow)

				const res = await service.execute(makeCtx(), { petId: 5 })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
