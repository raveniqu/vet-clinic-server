import { describe, expect, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { RunningNumberSequenceRepository } from "src/core/running-number-sequence.repo"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { EmergencyRegistration } from "src/module/emergency-registration/domain/emergency-registration.domain"
import type { EmergencyRegistrationRepository, EmergencyRegistrationUnitOfWorkRepos } from "src/module/emergency-registration/domain/emergency-registration.repo"
import { type RegisterEmergencyRequest, RegisterEmergencyService } from "./register-emergency.service"

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client-cancelled")
	}
	return { signal: controller.signal, actor: null }
}

function makeRequest(overrides: Partial<RegisterEmergencyRequest> = {}): RegisterEmergencyRequest {
	return {
		prefix: "MR",
		firstName: "สมชาย",
		phoneNo: "0812345678",
		petName: "มะลิ",
		petSpeciesId: 1,
		...overrides,
	}
}

type FakeState = {
	speciesExistsResult: Result<boolean, UnexpectedError>
	ownSequenceResult: Result<number, UnexpectedError>
	petSequenceResult: Result<number, UnexpectedError>
	createOwnerResult: Result<number, ConflictError | UnexpectedError>
	createPetResult: Result<number, UnexpectedError>
	uowCallCount: number
	capturedOwnerCode: string | null
	capturedPetCode: string | null
	capturedOwnerIdForPet: number | null
	capturedSequenceDates: string[]
}

function makeService(overrides: Partial<FakeState> = {}, nowIso = "2026-12-11T17:05:00.000Z") {
	const state: FakeState = {
		speciesExistsResult: ok(true),
		ownSequenceResult: ok(7),
		petSequenceResult: ok(12),
		createOwnerResult: ok(101),
		createPetResult: ok(202),
		uowCallCount: 0,
		capturedOwnerCode: null,
		capturedPetCode: null,
		capturedOwnerIdForPet: null,
		capturedSequenceDates: [],
		...overrides,
	}

	const emergencyRegistrations: EmergencyRegistrationRepository = {
		async speciesExists() {
			return state.speciesExistsResult
		},
		async createOwner(_ctx, _registration: EmergencyRegistration, ownerCode: string) {
			state.capturedOwnerCode = ownerCode
			return state.createOwnerResult
		},
		async createPet(_ctx, ownerId: number, _registration: EmergencyRegistration, petCode: string) {
			state.capturedOwnerIdForPet = ownerId
			state.capturedPetCode = petCode
			return state.createPetResult
		},
	}

	const sequences: RunningNumberSequenceRepository = {
		async nextNumber(_ctx, prefix: string, sequenceDate: string) {
			state.capturedSequenceDates.push(`${prefix}:${sequenceDate}`)
			if (prefix === "OWN") {
				return state.ownSequenceResult
			}
			return state.petSequenceResult
		},
	}

	const uow: UnitOfWork<EmergencyRegistrationUnitOfWorkRepos> = {
		async run(work) {
			state.uowCallCount += 1
			return work({ emergencyRegistrations: emergencyRegistrations, sequences: sequences })
		},
	}

	const letterCalls = ["AB", "CD"]
	let letterIdx = 0
	const service = new RegisterEmergencyService(
		uow,
		{ now: () => new Date(nowIso) },
		{
			nextTwoLetters: () => {
				const next = letterCalls[letterIdx] ?? "ZZ"
				letterIdx += 1
				return next
			},
		}
	)

	return { service: service, state: state }
}

describe("RegisterEmergencyService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("validates species, generates Bangkok monthly OWN and PET codes, creates owner and pet, and returns IDs", async () => {
				// 2026-12-31T18:00:00Z is 2027-01-01T01:00:00+07:00 in Asia/Bangkok
				const { service, state } = makeService({}, "2026-12-31T18:00:00.000Z")

				const result = await service.execute(makeCtx(), makeRequest())

				expect(result.isOk()).toBe(true)
				expect(result._unsafeUnwrap()).toEqual({ ownerId: 101, petId: 202 })
				expect(state.uowCallCount).toBe(1)
				expect(state.capturedSequenceDates).toEqual(["OWN:2027-01-01", "PET:2027-01-01"])
				expect(state.capturedOwnerCode).toBe("OWN-202701-AB0007")
				expect(state.capturedPetCode).toBe("PET-202701-CD0012")
				expect(state.capturedOwnerIdForPet).toBe(101)
			})
		})

		describe("Unhappy cases", () => {
			test("fails fast with DomainValidationError before opening UoW on blank firstName", async () => {
				const { service, state } = makeService()

				const result = await service.execute(makeCtx(), makeRequest({ firstName: "   " }))

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(state.uowCallCount).toBe(0)
			})

			test("returns DomainValidationError when pet species does not exist", async () => {
				const { service, state } = makeService({ speciesExistsResult: ok(false) })

				const result = await service.execute(makeCtx(), makeRequest({ petSpeciesId: 999 }))

				expect(result.isErr()).toBe(true)
				const error = result._unsafeUnwrapErr()
				expect(error).toBeInstanceOf(DomainValidationError)
				expect(error.message).toBe("Pet species not found.")
				expect(state.capturedOwnerCode).toBeNull()
			})

			test("propagates ConflictError when createOwner hits active phone_no conflict", async () => {
				const conflict = new ConflictError("An active owner with this phone_no already exists.", "uniq_owners_phone_no_live")
				const { service, state } = makeService({ createOwnerResult: err(conflict) })

				const result = await service.execute(makeCtx(), makeRequest())

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBe(conflict)
				expect(state.capturedPetCode).toBeNull()
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when signal is already aborted", async () => {
				const { service, state } = makeService()

				const result = await service.execute(makeCtx(true), makeRequest())

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(state.uowCallCount).toBe(0)
			})

			test("propagates UnexpectedError from speciesExists, sequence allocation, or createPet", async () => {
				const dbErr = new UnexpectedError("DB connection lost", new Error("ECONNRESET"))
				const { service } = makeService({ createPetResult: err(dbErr) })

				const result = await service.execute(makeCtx(), makeRequest())

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBe(dbErr)
			})
		})
	})
})
