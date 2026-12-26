import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServiceCatalogDbSnapshot } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServicePriceDbSnapshot, ServicePriceOverlapAdjustment } from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-price.repo"
import { CreateServicePriceService } from "src/module/clinic-settings/use-case/command/create-service-price/create-service-price.service"

const fixedNow = new Date("2026-06-01T00:00:00.000Z")
const fixedClock: Clock = { now: () => fixedNow }

const sampleCatalog: ServiceCatalogDbSnapshot = {
	id: 10,
	serviceName: "Exam",
	serviceCategoryId: 1,
	description: null,
	serviceDurationMinutes: 30,
	preBufferMinutes: 0,
	postBufferMinutes: 0,
	requiresAppointment: true,
	requiresVeterinarian: true,
	isTaxable: false,
	status: "ACTIVE",
	displayOrder: 0,
}

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

function makeUow(repos: ServicePriceUnitOfWorkRepos): UnitOfWork<ServicePriceUnitOfWorkRepos> {
	return {
		async run(fn) {
			return fn(repos)
		},
	}
}

function makeRepos(overrides: {
	readonly catalog?: ServiceCatalogDbSnapshot | null
	readonly overlapping?: readonly ServicePriceDbSnapshot[]
	readonly onAdjust?: (adj: readonly ServicePriceOverlapAdjustment[]) => void
	readonly onOverlapQuery?: () => void
	readonly onCreate?: () => void
	readonly onCatalogLock?: () => void
	readonly createError?: UnexpectedError
}): ServicePriceUnitOfWorkRepos {
	return {
		serviceCatalogs: {
			async findByIdForUpdate() {
				overrides.onCatalogLock?.()
				return ok(overrides.catalog === undefined ? sampleCatalog : overrides.catalog)
			},
		},
		servicePrices: {
			async findCatalogIdById() {
				throw new Error("unused")
			},
			async findByIdForUpdate() {
				throw new Error("unused")
			},
			async findOverlappingActive() {
				overrides.onOverlapQuery?.()
				return ok(overrides.overlapping ?? [])
			},
			async create(_ctx, serviceCatalogId, data) {
				overrides.onCreate?.()
				if (overrides.createError !== undefined) {
					return err(overrides.createError)
				}
				return ok({
					id: 99,
					serviceCatalogId: serviceCatalogId,
					unitPrice: data.unitPrice,
					priceReason: data.priceReason,
					effectiveFrom: data.effectiveFrom.toISOString(),
					effectiveTo: data.effectiveTo === null ? null : data.effectiveTo.toISOString(),
					status: data.status,
					createdAt: fixedNow.toISOString(),
					updatedAt: fixedNow.toISOString(),
				})
			},
			async applyOverlapAdjustments(_ctx, adjustments) {
				overrides.onAdjust?.(adjustments)
				return ok(undefined)
			},
			async applyDraftUpdate() {
				throw new Error("unused")
			},
			async applyStatusTransition() {
				throw new Error("unused")
			},
		},
	}
}

describe("CreateServicePriceService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("skips overlap query for DRAFT status and locks parent catalog", async () => {
				const calls: string[] = []
				const service = new CreateServicePriceService(
					makeUow(
						makeRepos({
							onCatalogLock: () => calls.push("lock_catalog"),
							onOverlapQuery: () => calls.push("overlap"),
							onCreate: () => calls.push("create"),
						})
					),
					fixedClock
				)

				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 10,
					unitPrice: 300,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "DRAFT",
				})
				expect(res.isOk()).toBe(true)
				expect(calls).toEqual(["lock_catalog", "create"])
			})

			test("trims strictly earlier overlapping ACTIVE price to ENDED when new.effective_from <= NOW()", async () => {
				const recorded: ServicePriceOverlapAdjustment[] = []
				const earlier: ServicePriceDbSnapshot = {
					id: 1,
					serviceCatalogId: 10,
					unitPrice: 200,
					priceReason: null,
					effectiveFrom: new Date("2026-01-01T00:00:00Z"),
					effectiveTo: null,
					status: "ACTIVE",
				}
				const service = new CreateServicePriceService(
					makeUow(
						makeRepos({
							overlapping: [earlier],
							onAdjust: (adj) => recorded.push(...adj),
						})
					),
					fixedClock
				)

				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 10,
					unitPrice: 350,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})
				expect(res.isOk()).toBe(true)
				expect(recorded).toEqual([{ id: 1, effectiveTo: new Date("2026-06-01T00:00:00Z"), status: "ENDED" }])
			})

			test("keeps strictly earlier overlapping ACTIVE price as ACTIVE for future handover", async () => {
				const recorded: ServicePriceOverlapAdjustment[] = []
				const earlier: ServicePriceDbSnapshot = {
					id: 1,
					serviceCatalogId: 10,
					unitPrice: 200,
					priceReason: null,
					effectiveFrom: new Date("2026-01-01T00:00:00Z"),
					effectiveTo: null,
					status: "ACTIVE",
				}
				const service = new CreateServicePriceService(
					makeUow(
						makeRepos({
							overlapping: [earlier],
							onAdjust: (adj) => recorded.push(...adj),
						})
					),
					fixedClock
				)

				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 10,
					unitPrice: 350,
					effectiveFrom: "2026-07-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})
				expect(res.isOk()).toBe(true)
				expect(recorded).toEqual([{ id: 1, effectiveTo: new Date("2026-07-01T00:00:00Z"), status: "ACTIVE" }])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 404 NotFoundError when parent service catalog does not exist", async () => {
				const service = new CreateServicePriceService(makeUow(makeRepos({ catalog: null })), fixedClock)
				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 999,
					unitPrice: 100,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "DRAFT",
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(res._unsafeUnwrapErr().message).toBe("Service catalog not found.")
			})

			test("returns 409 ConflictError without inserting when autoCloseActiveOverlap is false and overlap exists", async () => {
				let created = false
				const service = new CreateServicePriceService(
					makeUow(
						makeRepos({
							overlapping: [
								{
									id: 1,
									serviceCatalogId: 10,
									unitPrice: 200,
									priceReason: null,
									effectiveFrom: new Date("2026-01-01T00:00:00Z"),
									effectiveTo: null,
									status: "ACTIVE",
								},
							],
							onCreate: () => {
								created = true
							},
						})
					),
					fixedClock
				)

				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 10,
					unitPrice: 350,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
					autoCloseActiveOverlap: false,
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(created).toBe(false)
			})

			test("returns 422 DomainValidationError before opening UoW on invalid input", async () => {
				let uowCalled = false
				const service = new CreateServicePriceService(
					{
						async run(fn) {
							uowCalled = true
							return fn(makeRepos({}))
						},
					},
					fixedClock
				)
				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 10,
					unitPrice: -10,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(uowCalled).toBe(false)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before UoW when already aborted", async () => {
				let uowCalled = false
				const controller = new AbortController()
				controller.abort()
				const service = new CreateServicePriceService(
					{
						async run(fn) {
							uowCalled = true
							return fn(makeRepos({}))
						},
					},
					fixedClock
				)
				const res = await service.execute(makeCtx(controller.signal), {
					serviceCatalogId: 10,
					unitPrice: 100,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(uowCalled).toBe(false)
			})

			test("propagates UnexpectedError from repository create", async () => {
				const service = new CreateServicePriceService(makeUow(makeRepos({ createError: new UnexpectedError("DB error", null) })), fixedClock)
				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 10,
					unitPrice: 100,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "DRAFT",
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
