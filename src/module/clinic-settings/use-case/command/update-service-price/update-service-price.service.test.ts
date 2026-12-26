import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServicePriceDbSnapshot, ServicePriceDraftColumnChanges } from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-price.repo"
import { UpdateServicePriceService } from "src/module/clinic-settings/use-case/command/update-service-price/update-service-price.service"

const sampleDraft: ServicePriceDbSnapshot = {
	id: 5,
	serviceCatalogId: 10,
	unitPrice: 200,
	priceReason: "Launch",
	effectiveFrom: new Date("2026-06-01T00:00:00.000Z"),
	effectiveTo: new Date("2026-07-01T00:00:00.000Z"),
	status: "DRAFT",
}

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

function makeRepos(options: {
	readonly existing?: ServicePriceDbSnapshot | null
	readonly onUpdate?: (id: number, changes: ServicePriceDraftColumnChanges) => void
	readonly updateError?: UnexpectedError
}): ServicePriceUnitOfWorkRepos {
	return {
		serviceCatalogs: {
			async findByIdForUpdate() {
				throw new Error("unused")
			},
		},
		servicePrices: {
			async findCatalogIdById() {
				throw new Error("unused")
			},
			async findByIdForUpdate() {
				return ok(options.existing === undefined ? sampleDraft : options.existing)
			},
			async findOverlappingActive() {
				throw new Error("unused")
			},
			async create() {
				throw new Error("unused")
			},
			async applyOverlapAdjustments() {
				throw new Error("unused")
			},
			async applyDraftUpdate(_ctx, id, changes) {
				options.onUpdate?.(id, changes)
				return options.updateError !== undefined ? err(options.updateError) : ok(undefined)
			},
			async applyStatusTransition() {
				throw new Error("unused")
			},
		},
	}
}

function makeUow(repos: ServicePriceUnitOfWorkRepos): UnitOfWork<ServicePriceUnitOfWorkRepos> {
	return {
		async run(fn) {
			return fn(repos)
		},
	}
}

describe("UpdateServicePriceService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("skips DB write on total no-op including equivalent timezone offsets", async () => {
				let updated = false
				const service = new UpdateServicePriceService(
					makeUow(
						makeRepos({
							onUpdate: () => {
								updated = true
							},
						})
					)
				)

				const res = await service.execute(makeCtx(new AbortController().signal), {
					id: 5,
					unitPrice: 200,
					priceReason: "  Launch  ",
					effectiveFrom: "2026-06-01T07:00:00+07:00",
					effectiveTo: "2026-07-01T07:00:00+07:00",
				})
				expect(res.isOk()).toBe(true)
				expect(updated).toBe(false)
			})

			test("writes only changed columns on real DRAFT update", async () => {
				const captured: ServicePriceDraftColumnChanges[] = []
				const service = new UpdateServicePriceService(
					makeUow(
						makeRepos({
							onUpdate: (_id, changes) => {
								captured.push(changes)
							},
						})
					)
				)

				const res = await service.execute(makeCtx(new AbortController().signal), {
					id: 5,
					unitPrice: 275.5,
					priceReason: "Adjusted",
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
				})
				expect(res.isOk()).toBe(true)
				expect(captured).toEqual([
					{
						unitPrice: 275.5,
						priceReason: "Adjusted",
						effectiveTo: null,
					},
				])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 404 NotFoundError when target price is missing", async () => {
				const service = new UpdateServicePriceService(makeUow(makeRepos({ existing: null })))
				const res = await service.execute(makeCtx(new AbortController().signal), {
					id: 999,
					unitPrice: 200,
					priceReason: null,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(res._unsafeUnwrapErr().message).toBe("Service price not found.")
			})

			test("returns 409 ConflictError when editing non-DRAFT price", async () => {
				const service = new UpdateServicePriceService(makeUow(makeRepos({ existing: { ...sampleDraft, status: "ACTIVE" } })))
				const res = await service.execute(makeCtx(new AbortController().signal), {
					id: 5,
					unitPrice: 200,
					priceReason: null,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(res._unsafeUnwrapErr().message).toBe("Only DRAFT service prices can be edited.")
			})

			test("returns 422 DomainValidationError before opening UoW on invalid fields", async () => {
				let uowCalled = false
				const service = new UpdateServicePriceService({
					async run(fn) {
						uowCalled = true
						return fn(makeRepos({}))
					},
				})
				const res = await service.execute(makeCtx(new AbortController().signal), {
					id: 5,
					unitPrice: 100.123,
					priceReason: null,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
				})
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(uowCalled).toBe(false)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when already aborted and propagates UnexpectedError", async () => {
				const controller = new AbortController()
				controller.abort()
				const aborted = await new UpdateServicePriceService(makeUow(makeRepos({}))).execute(makeCtx(controller.signal), {
					id: 5,
					unitPrice: 200,
					priceReason: null,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
				})
				expect(aborted._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)

				const failed = await new UpdateServicePriceService(makeUow(makeRepos({ updateError: new UnexpectedError("DB fail", null) }))).execute(
					makeCtx(new AbortController().signal),
					{
						id: 5,
						unitPrice: 300,
						priceReason: null,
						effectiveFrom: "2026-06-01T00:00:00Z",
						effectiveTo: null,
					}
				)
				expect(failed._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
