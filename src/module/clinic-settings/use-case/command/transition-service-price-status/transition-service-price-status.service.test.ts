import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServiceCatalogDbSnapshot } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServicePriceDbSnapshot, ServicePriceOverlapAdjustment, ServicePriceTransitionTargetStatus } from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-price.repo"
import { TransitionServicePriceStatusService } from "src/module/clinic-settings/use-case/command/transition-service-price-status/transition-service-price-status.service"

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

const sampleDraft: ServicePriceDbSnapshot = {
	id: 5,
	serviceCatalogId: 10,
	unitPrice: 300,
	priceReason: null,
	effectiveFrom: new Date("2026-06-01T00:00:00.000Z"),
	effectiveTo: null,
	status: "DRAFT",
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

function makeRepos(options: {
	readonly catalogId?: number | null
	readonly catalog?: ServiceCatalogDbSnapshot | null
	readonly existing?: ServicePriceDbSnapshot | null
	readonly overlapping?: readonly ServicePriceDbSnapshot[]
	readonly trace?: string[]
	readonly onAdjust?: (adjustments: readonly ServicePriceOverlapAdjustment[]) => void
	readonly onTransition?: (status: ServicePriceTransitionTargetStatus, effectiveTo?: Date) => void
	readonly transitionError?: UnexpectedError
}): ServicePriceUnitOfWorkRepos {
	return {
		serviceCatalogs: {
			async findByIdForUpdate() {
				options.trace?.push("lock_catalog")
				return ok(options.catalog === undefined ? sampleCatalog : options.catalog)
			},
		},
		servicePrices: {
			async findCatalogIdById() {
				options.trace?.push("find_catalog_id")
				return ok(options.catalogId === undefined ? 10 : options.catalogId)
			},
			async findByIdForUpdate() {
				options.trace?.push("lock_price")
				return ok(options.existing === undefined ? sampleDraft : options.existing)
			},
			async findOverlappingActive() {
				options.trace?.push("find_overlapping")
				return ok(options.overlapping ?? [])
			},
			async create() {
				throw new Error("unused")
			},
			async applyOverlapAdjustments(_ctx, adjustments) {
				options.trace?.push("apply_overlap")
				options.onAdjust?.(adjustments)
				return ok(undefined)
			},
			async applyDraftUpdate() {
				throw new Error("unused")
			},
			async applyStatusTransition(_ctx, _id, status, effectiveTo) {
				options.trace?.push("apply_transition")
				options.onTransition?.(status, effectiveTo)
				return options.transitionError !== undefined ? err(options.transitionError) : ok(undefined)
			},
		},
	}
}

describe("TransitionServicePriceStatusService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("locks parent catalog before target price on DRAFT -> ACTIVE and applies overlap adjustments", async () => {
				const trace: string[] = []
				const adjusted: ServicePriceOverlapAdjustment[] = []
				const transitioned: Array<{ status: ServicePriceTransitionTargetStatus; effectiveTo?: Date }> = []

				const earlier: ServicePriceDbSnapshot = {
					id: 1,
					serviceCatalogId: 10,
					unitPrice: 200,
					priceReason: null,
					effectiveFrom: new Date("2026-01-01T00:00:00Z"),
					effectiveTo: null,
					status: "ACTIVE",
				}

				const service = new TransitionServicePriceStatusService(
					makeUow(
						makeRepos({
							trace: trace,
							overlapping: [earlier],
							onAdjust: (adj) => adjusted.push(...adj),
							onTransition: (status, effectiveTo) => transitioned.push({ status: status, effectiveTo: effectiveTo }),
						})
					),
					fixedClock
				)

				const res = await service.execute(makeCtx(new AbortController().signal), { id: 5, status: "ACTIVE" })
				expect(res.isOk()).toBe(true)
				expect(trace).toEqual(["find_catalog_id", "lock_catalog", "lock_price", "find_overlapping", "apply_overlap", "apply_transition"])
				expect(adjusted).toEqual([{ id: 1, effectiveTo: new Date("2026-06-01T00:00:00Z"), status: "ENDED" }])
				expect(transitioned).toEqual([{ status: "ACTIVE", effectiveTo: undefined }])
			})

			test("skips overlap query and DB write when already in target status (idempotent no-op)", async () => {
				const trace: string[] = []
				const service = new TransitionServicePriceStatusService(makeUow(makeRepos({ existing: { ...sampleDraft, status: "ACTIVE" }, trace: trace })), fixedClock)

				const res = await service.execute(makeCtx(new AbortController().signal), { id: 5, status: "ACTIVE" })
				expect(res.isOk()).toBe(true)
				expect(trace).toEqual(["find_catalog_id", "lock_catalog", "lock_price"])
			})

			test("closes effective_to on started ACTIVE -> ENDED when open-ended", async () => {
				const captured: Array<{ status: ServicePriceTransitionTargetStatus; effectiveTo?: Date }> = []
				const service = new TransitionServicePriceStatusService(
					makeUow(
						makeRepos({
							existing: { ...sampleDraft, status: "ACTIVE", effectiveFrom: new Date("2026-05-01T00:00:00Z"), effectiveTo: null },
							onTransition: (status, effectiveTo) => captured.push({ status: status, effectiveTo: effectiveTo }),
						})
					),
					fixedClock
				)

				const res = await service.execute(makeCtx(new AbortController().signal), { id: 5, status: "ENDED" })
				expect(res.isOk()).toBe(true)
				expect(captured).toEqual([{ status: "ENDED", effectiveTo: fixedNow }])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 404 NotFoundError when price is missing on lookup or after lock", async () => {
				const missingInitial = await new TransitionServicePriceStatusService(makeUow(makeRepos({ catalogId: null })), fixedClock).execute(
					makeCtx(new AbortController().signal),
					{ id: 999, status: "ACTIVE" }
				)
				expect(missingInitial._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)

				const missingAfterLock = await new TransitionServicePriceStatusService(makeUow(makeRepos({ existing: null })), fixedClock).execute(
					makeCtx(new AbortController().signal),
					{ id: 5, status: "ACTIVE" }
				)
				expect(missingAfterLock._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
			})

			test("returns 422 on future ACTIVE -> ENDED and 409 on terminal transition or overlap conflict", async () => {
				const futureEnd = await new TransitionServicePriceStatusService(
					makeUow(makeRepos({ existing: { ...sampleDraft, status: "ACTIVE", effectiveFrom: new Date("2026-07-01T00:00:00Z") } })),
					fixedClock
				).execute(makeCtx(new AbortController().signal), { id: 5, status: "ENDED" })
				expect(futureEnd._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)

				const terminal = await new TransitionServicePriceStatusService(makeUow(makeRepos({ existing: { ...sampleDraft, status: "ENDED" } })), fixedClock).execute(
					makeCtx(new AbortController().signal),
					{ id: 5, status: "CANCELLED" }
				)
				expect(terminal._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)

				const conflict = await new TransitionServicePriceStatusService(
					makeUow(
						makeRepos({
							overlapping: [
								{
									id: 1,
									serviceCatalogId: 10,
									unitPrice: 200,
									priceReason: null,
									effectiveFrom: new Date("2026-06-01T00:00:00Z"),
									effectiveTo: null,
									status: "ACTIVE",
								},
							],
						})
					),
					fixedClock
				).execute(makeCtx(new AbortController().signal), { id: 5, status: "ACTIVE" })
				expect(conflict._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when already aborted and propagates UnexpectedError", async () => {
				const controller = new AbortController()
				controller.abort()
				const aborted = await new TransitionServicePriceStatusService(makeUow(makeRepos({})), fixedClock).execute(makeCtx(controller.signal), {
					id: 5,
					status: "CANCELLED",
				})
				expect(aborted._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)

				const failed = await new TransitionServicePriceStatusService(makeUow(makeRepos({ transitionError: new UnexpectedError("DB fail", null) })), fixedClock).execute(
					makeCtx(new AbortController().signal),
					{ id: 5, status: "CANCELLED" }
				)
				expect(failed._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})

			test("returns UnexpectedError when locked price belongs to a different catalog than pre-lock lookup", async () => {
				const mismatched = await new TransitionServicePriceStatusService(
					makeUow(makeRepos({ catalogId: 10, existing: { ...sampleDraft, serviceCatalogId: 99 } })),
					fixedClock
				).execute(makeCtx(new AbortController().signal), { id: 5, status: "ACTIVE" })
				expect(mismatched._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
				expect(mismatched._unsafeUnwrapErr().message).toBe("Service price changed parent catalog during status transition.")
			})
		})
	})
})
