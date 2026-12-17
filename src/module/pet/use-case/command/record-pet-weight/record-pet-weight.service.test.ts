import { describe, expect, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { PetWeight } from "src/module/pet/domain/pet-weight.domain"
import type { PetWeightRepository } from "src/module/pet/domain/pet-weight.repo"
import { type RecordPetWeightRepos, RecordPetWeightService } from "./record-pet-weight.service"

const FIXED_NOW = new Date("2026-12-07T10:00:00.000Z")
const fixedClock: Clock = { now: () => FIXED_NOW }

function makeCtx(aborted = false): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client disconnected")
	}
	return { signal: controller.signal, actor: null }
}

function makeFakeDeps(options: {
	readonly petExists?: boolean
	readonly insertedId?: number
	readonly lockError?: UnexpectedError
	readonly insertError?: UnexpectedError
}) {
	let uowCalls = 0
	const inserted: PetWeight[] = []

	const repo: PetWeightRepository = {
		async lockActivePetForKeyShare() {
			if (options.lockError !== undefined) {
				return err(options.lockError)
			}
			return ok(options.petExists ?? true)
		},
		async insert(_ctx, weight) {
			if (options.insertError !== undefined) {
				return err(options.insertError)
			}
			inserted.push(weight)
			return ok(options.insertedId ?? 101)
		},
	}

	const uow: UnitOfWork<RecordPetWeightRepos> = {
		async run<T, E>(work: (repos: RecordPetWeightRepos) => Promise<Result<T, E>>) {
			uowCalls += 1
			return work({ petWeights: repo })
		},
	}

	return {
		service: new RecordPetWeightService(uow, fixedClock),
		getUowCalls: () => uowCalls,
		inserted: inserted,
	}
}

describe("RecordPetWeightService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("locks active pet, inserts weight, and returns created id", async () => {
				const { service, getUowCalls, inserted } = makeFakeDeps({ petExists: true, insertedId: 55 })

				const result = await service.execute(makeCtx(), {
					petId: 12,
					weightKg: 6.25,
					measuredAt: "2026-12-06T08:00:00Z",
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({ id: 55 })
				}
				expect(getUowCalls()).toBe(1)
				expect(inserted).toHaveLength(1)
				expect(inserted[0]?.weightKg).toBe(6.25)
				expect(inserted[0]?.measuredAt?.toISOString()).toBe("2026-12-06T08:00:00.000Z")
			})
		})

		describe("Unhappy cases", () => {
			test("fails fast with DomainValidationError before opening UoW on invalid weight or future measuredAt", async () => {
				const { service, getUowCalls } = makeFakeDeps({ petExists: true })

				const badWeight = await service.execute(makeCtx(), { petId: 12, weightKg: 0 })
				const futureDate = await service.execute(makeCtx(), {
					petId: 12,
					weightKg: 5,
					measuredAt: "2026-12-07T10:00:01Z",
				})

				expect(badWeight.isErr()).toBe(true)
				if (badWeight.isErr()) {
					expect(badWeight.error).toBeInstanceOf(DomainValidationError)
				}
				expect(futureDate.isErr()).toBe(true)
				if (futureDate.isErr()) {
					expect(futureDate.error).toBeInstanceOf(DomainValidationError)
				}
				expect(getUowCalls()).toBe(0)
			})

			test("returns NotFoundError when pet is missing or soft-deleted", async () => {
				const { service, inserted } = makeFakeDeps({ petExists: false })

				const result = await service.execute(makeCtx(), { petId: 999, weightKg: 4.5 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
				}
				expect(inserted).toHaveLength(0)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when signal is aborted", async () => {
				const { service, getUowCalls } = makeFakeDeps({ petExists: true })

				const result = await service.execute(makeCtx(true), { petId: 12, weightKg: 4.5 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(getUowCalls()).toBe(0)
			})

			test("propagates UnexpectedError from repository", async () => {
				const { service } = makeFakeDeps({ insertError: new UnexpectedError("db down", null) })

				const result = await service.execute(makeCtx(), { petId: 12, weightKg: 4.5 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
