import { describe, expect, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ClinicBusinessHourColumnChanges, ClinicBusinessHourDbSnapshot } from "src/module/clinic-settings/domain/clinic-business-hours.domain"
import type { ClinicBusinessHoursUnitOfWorkRepos } from "src/module/clinic-settings/domain/clinic-business-hours.repo"
import { UpdateClinicBusinessHoursService } from "./update-clinic-business-hours.service"

function makeCtx(aborted: boolean): { readonly ctx: RequestContext; readonly controller: AbortController } {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client disconnected")
	}
	return { ctx: { signal: controller.signal, actor: null }, controller: controller }
}

function makeSnapshots(): readonly ClinicBusinessHourDbSnapshot[] {
	return [
		{ id: 1, dayOfWeek: 1, openTime: "09:00", closeTime: "18:00", isOpen: true },
		{ id: 2, dayOfWeek: 2, openTime: "09:00", closeTime: "18:00", isOpen: true },
		{ id: 3, dayOfWeek: 3, openTime: "09:00", closeTime: "18:00", isOpen: true },
	]
}

function makeFakeUow(options: {
	readonly rows?: readonly ClinicBusinessHourDbSnapshot[]
	readonly onFindForUpdate?: (ids: readonly number[]) => Promise<Result<readonly ClinicBusinessHourDbSnapshot[], RequestAbortedError | UnexpectedError>> | undefined
	readonly onApplyUpdate?: (id: number, changes: ClinicBusinessHourColumnChanges) => Promise<Result<void, RequestAbortedError | UnexpectedError>>
	readonly onAbortDuringTx?: () => void
}): {
	readonly uow: UnitOfWork<ClinicBusinessHoursUnitOfWorkRepos>
	readonly calls: {
		uowRuns: number
		lockedIds: number[][]
		updates: { readonly id: number; readonly changes: ClinicBusinessHourColumnChanges }[]
	}
} {
	const calls = {
		uowRuns: 0,
		lockedIds: [] as number[][],
		updates: [] as { readonly id: number; readonly changes: ClinicBusinessHourColumnChanges }[],
	}
	const rows = options.rows ?? makeSnapshots()

	const uow: UnitOfWork<ClinicBusinessHoursUnitOfWorkRepos> = {
		async run(fn) {
			calls.uowRuns++
			return fn({
				clinicBusinessHours: {
					async findByIdsForUpdate(_ctx, ids) {
						calls.lockedIds.push([...ids])
						const override = options.onFindForUpdate?.(ids)
						if (override !== undefined) {
							return override
						}
						options.onAbortDuringTx?.()
						const idSet = new Set(ids)
						return ok(rows.filter((r) => idSet.has(r.id)))
					},
					async applyUpdate(_ctx, id, changes) {
						calls.updates.push({ id: id, changes: changes })
						if (options.onApplyUpdate !== undefined) {
							return options.onApplyUpdate(id, changes)
						}
						return ok(undefined)
					},
				},
			})
		},
	}

	return { uow: uow, calls: calls }
}

describe("UpdateClinicBusinessHoursService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("locks requested IDs sorted ascending and updates only changed rows", async () => {
				const { uow, calls } = makeFakeUow({})
				const service = new UpdateClinicBusinessHoursService(uow)
				const { ctx } = makeCtx(false)

				const result = await service.execute(ctx, {
					items: [
						{ id: 3, openTime: "08:30", closeTime: "18:00", isOpen: true },
						{ id: 1, openTime: "09:00", closeTime: "18:00", isOpen: true },
						{ id: 2, openTime: "09:00", closeTime: "17:00", isOpen: false },
					],
				})

				expect(result.isOk()).toBe(true)
				expect(calls.uowRuns).toBe(1)
				expect(calls.lockedIds).toEqual([[1, 2, 3]])
				expect(calls.updates).toEqual([
					{ id: 3, changes: { openTime: "08:30" } },
					{ id: 2, changes: { closeTime: "17:00", isOpen: false } },
				])
			})

			test("skips all updates on total no-op", async () => {
				const { uow, calls } = makeFakeUow({})
				const service = new UpdateClinicBusinessHoursService(uow)
				const { ctx } = makeCtx(false)

				const result = await service.execute(ctx, {
					items: [{ id: 1, openTime: "09:00", closeTime: "18:00", isOpen: true }],
				})

				expect(result.isOk()).toBe(true)
				expect(calls.uowRuns).toBe(1)
				expect(calls.updates).toEqual([])
			})
		})

		describe("Unhappy cases", () => {
			test("returns DomainValidationError without opening transaction on duplicate IDs", async () => {
				const { uow, calls } = makeFakeUow({})
				const service = new UpdateClinicBusinessHoursService(uow)
				const { ctx } = makeCtx(false)

				const result = await service.execute(ctx, {
					items: [
						{ id: 1, openTime: "09:00", closeTime: "18:00", isOpen: true },
						{ id: 1, openTime: "10:00", closeTime: "18:00", isOpen: true },
					],
				})

				expect(result.isErr()).toBe(true)
				expect(calls.uowRuns).toBe(0)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(DomainValidationError)
			})

			test("returns NotFoundError and applies zero writes when any ID is missing", async () => {
				const { uow, calls } = makeFakeUow({})
				const service = new UpdateClinicBusinessHoursService(uow)
				const { ctx } = makeCtx(false)

				const result = await service.execute(ctx, {
					items: [
						{ id: 1, openTime: "08:00", closeTime: "18:00", isOpen: true },
						{ id: 999, openTime: "09:00", closeTime: "18:00", isOpen: true },
					],
				})

				expect(result.isErr()).toBe(true)
				expect(calls.lockedIds).toEqual([[1, 999]])
				expect(calls.updates).toEqual([])
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(NotFoundError)
				expect(result.error.message).toContain("999")
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening transaction when already aborted", async () => {
				const { uow, calls } = makeFakeUow({})
				const service = new UpdateClinicBusinessHoursService(uow)
				const { ctx } = makeCtx(true)

				const result = await service.execute(ctx, {
					items: [{ id: 1, openTime: "08:00", closeTime: "18:00", isOpen: true }],
				})

				expect(calls.uowRuns).toBe(0)
				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(RequestAbortedError)
			})

			test("returns RequestAbortedError without writing if aborted after lock", async () => {
				const { ctx, controller } = makeCtx(false)
				const { uow, calls } = makeFakeUow({
					onAbortDuringTx: () => {
						controller.abort("disconnected mid-tx")
					},
				})
				const service = new UpdateClinicBusinessHoursService(uow)

				const result = await service.execute(ctx, {
					items: [{ id: 1, openTime: "08:00", closeTime: "18:00", isOpen: true }],
				})

				expect(calls.updates).toEqual([])
				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(RequestAbortedError)
			})

			test("stops subsequent applyUpdate calls and returns RequestAbortedError when aborted mid-loop", async () => {
				const { ctx, controller } = makeCtx(false)
				const { uow, calls } = makeFakeUow({
					onApplyUpdate: async () => {
						controller.abort("disconnected mid-loop")
						return ok(undefined)
					},
				})
				const service = new UpdateClinicBusinessHoursService(uow)

				const result = await service.execute(ctx, {
					items: [
						{ id: 1, openTime: "08:00", closeTime: "18:00", isOpen: true },
						{ id: 2, openTime: "08:30", closeTime: "18:00", isOpen: true },
						{ id: 3, openTime: "09:00", closeTime: "17:00", isOpen: false },
					],
				})

				expect(calls.updates).toHaveLength(1)
				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(RequestAbortedError)
			})

			test("propagates RequestAbortedError returned by findByIdsForUpdate and applyUpdate", async () => {
				const { ctx } = makeCtx(false)
				const findAbort = new RequestAbortedError("aborted during lock", null)
				const { uow: findAbortUow, calls: findAbortCalls } = makeFakeUow({
					onFindForUpdate: async () => err(findAbort),
				})
				const findAbortRes = await new UpdateClinicBusinessHoursService(findAbortUow).execute(ctx, {
					items: [{ id: 1, openTime: "08:00", closeTime: "18:00", isOpen: true }],
				})
				expect(findAbortCalls.updates).toEqual([])
				expect(findAbortRes.isErr()).toBe(true)
				if (findAbortRes.isErr()) {
					expect(findAbortRes.error).toBe(findAbort)
				}

				const applyAbort = new RequestAbortedError("aborted during write", null)
				const { uow: applyAbortUow } = makeFakeUow({
					onApplyUpdate: async () => err(applyAbort),
				})
				const applyAbortRes = await new UpdateClinicBusinessHoursService(applyAbortUow).execute(ctx, {
					items: [{ id: 1, openTime: "08:00", closeTime: "18:00", isOpen: true }],
				})
				expect(applyAbortRes.isErr()).toBe(true)
				if (applyAbortRes.isErr()) {
					expect(applyAbortRes.error).toBe(applyAbort)
				}
			})

			test("propagates UnexpectedError from applyUpdate", async () => {
				const { uow } = makeFakeUow({
					onApplyUpdate: async () => err(new UnexpectedError("write failed", null)),
				})
				const service = new UpdateClinicBusinessHoursService(uow)
				const { ctx } = makeCtx(false)

				const result = await service.execute(ctx, {
					items: [{ id: 1, openTime: "08:00", closeTime: "18:00", isOpen: true }],
				})

				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
