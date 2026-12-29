import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServiceCatalogUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-catalog.repo"
import type { ServiceCategoryDbSnapshot } from "src/module/clinic-settings/domain/service-category.domain"
import { CreateServiceCatalogService } from "src/module/clinic-settings/use-case/command/create-service-catalog/create-service-catalog.service"

const activeCategory: ServiceCategoryDbSnapshot = {
	id: 1,
	code: "CONSULTATION",
	name: "Consultation",
	description: null,
	parentCategoryId: null,
	isCustom: false,
	isActive: true,
	displayOrder: 10,
}

const inactiveCustomCategory: ServiceCategoryDbSnapshot = {
	id: 12,
	code: null,
	name: "Retired",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	isActive: false,
	displayOrder: 15,
}

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

function makeUow(repos: ServiceCatalogUnitOfWorkRepos, calls: { txCount: number }): UnitOfWork<ServiceCatalogUnitOfWorkRepos> {
	return {
		async run(fn) {
			calls.txCount += 1
			return fn(repos)
		},
	}
}

const baseRequest = {
	serviceName: "General Exam",
	serviceCategoryId: 1,
	serviceDurationMinutes: 30,
	initialPrice: {
		unitPrice: 400,
		effectiveFrom: "2026-01-01T00:00:00Z",
		effectiveTo: null,
		status: "ACTIVE" as const,
	},
}

describe("CreateServiceCatalogService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("validates active category, persists catalog and initial price inside one UoW, and attaches categoryCode + initialPrice", async () => {
				const calls = { txCount: 0, priceCatalogId: 0 }
				const repos: ServiceCatalogUnitOfWorkRepos = {
					serviceCategories: {
						async findById() {
							throw new Error("unused")
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							return ok(activeCategory)
						},
						async findByIdsForUpdate() {
							throw new Error("unused")
						},
						async findScopeForReorderForUpdate() {
							throw new Error("unused")
						},
						async findMaxDisplayOrderByParent() {
							throw new Error("unused")
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
						async applyDisplayOrders() {
							throw new Error("unused")
						},
					},
					serviceCatalogs: {
						async findByIdForUpdate() {
							throw new Error("unused")
						},
						async create(_ctx, data) {
							return ok({
								id: 42,
								...data,
								createdAt: "2026-01-01T00:00:00.000Z",
								updatedAt: "2026-01-01T00:00:00.000Z",
							})
						},
						async applyUpdate() {
							throw new Error("unused")
						},
					},
					servicePrices: {
						async create(_ctx, serviceCatalogId, data) {
							calls.priceCatalogId = serviceCatalogId
							return ok({
								id: 99,
								serviceCatalogId: serviceCatalogId,
								unitPrice: data.unitPrice,
								priceReason: data.priceReason,
								effectiveFrom: data.effectiveFrom.toISOString(),
								effectiveTo: data.effectiveTo === null ? null : data.effectiveTo.toISOString(),
								status: data.status,
								createdAt: "2026-01-01T00:00:00.000Z",
								updatedAt: "2026-01-01T00:00:00.000Z",
							})
						},
					},
				}

				const service = new CreateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), baseRequest)
				expect(result.isOk()).toBe(true)
				expect(calls.txCount).toBe(1)
				expect(calls.priceCatalogId).toBe(42)

				const created = result._unsafeUnwrap()
				expect(created.id).toBe(42)
				expect(created.categoryCode).toBe("CONSULTATION")
				expect(created.initialPrice.id).toBe(99)
				expect(created.initialPrice.serviceCatalogId).toBe(42)
				expect(created.initialPrice.unitPrice).toBe(400)
			})
		})

		describe("Unhappy cases", () => {
			test("returns DomainValidationError before opening UoW on invalid input", async () => {
				const calls = { txCount: 0 }
				const service = new CreateServiceCatalogService(makeUow({} as ServiceCatalogUnitOfWorkRepos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), { ...baseRequest, serviceName: "   " })
				expect(calls.txCount).toBe(0)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("returns NotFoundError when category does not exist", async () => {
				const calls = { txCount: 0 }
				const repos: ServiceCatalogUnitOfWorkRepos = {
					serviceCategories: {
						async findById() {
							throw new Error("unused")
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							return ok(null)
						},
						async findByIdsForUpdate() {
							throw new Error("unused")
						},
						async findScopeForReorderForUpdate() {
							throw new Error("unused")
						},
						async findMaxDisplayOrderByParent() {
							throw new Error("unused")
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
						async applyDisplayOrders() {
							throw new Error("unused")
						},
					},
					serviceCatalogs: {
						async findByIdForUpdate() {
							throw new Error("unused")
						},
						async create() {
							throw new Error("must not be called")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
					},
					servicePrices: {
						async create() {
							throw new Error("must not be called")
						},
					},
				}

				const service = new CreateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), baseRequest)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(result._unsafeUnwrapErr().message).toBe("Service category not found.")
			})

			test("returns DomainValidationError when category is inactive", async () => {
				const calls = { txCount: 0 }
				const repos: ServiceCatalogUnitOfWorkRepos = {
					serviceCategories: {
						async findById() {
							throw new Error("unused")
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							return ok(inactiveCustomCategory)
						},
						async findByIdsForUpdate() {
							throw new Error("unused")
						},
						async findScopeForReorderForUpdate() {
							throw new Error("unused")
						},
						async findMaxDisplayOrderByParent() {
							throw new Error("unused")
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
						async applyDisplayOrders() {
							throw new Error("unused")
						},
					},
					serviceCatalogs: {
						async findByIdForUpdate() {
							throw new Error("unused")
						},
						async create() {
							throw new Error("must not be called")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
					},
					servicePrices: {
						async create() {
							throw new Error("must not be called")
						},
					},
				}

				const service = new CreateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), { ...baseRequest, serviceCategoryId: 12 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(result._unsafeUnwrapErr().message).toBe("Service category must be active.")
			})

			test("propagates ConflictError from catalog insert without creating initial price", async () => {
				const calls = { txCount: 0, priceCreated: false }
				const repos: ServiceCatalogUnitOfWorkRepos = {
					serviceCategories: {
						async findById() {
							throw new Error("unused")
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							return ok(activeCategory)
						},
						async findByIdsForUpdate() {
							throw new Error("unused")
						},
						async findScopeForReorderForUpdate() {
							throw new Error("unused")
						},
						async findMaxDisplayOrderByParent() {
							throw new Error("unused")
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
						async applyDisplayOrders() {
							throw new Error("unused")
						},
					},
					serviceCatalogs: {
						async findByIdForUpdate() {
							throw new Error("unused")
						},
						async create() {
							return err(new ConflictError("A service catalog with this name already exists in this category.", "uq_service_catalogs_category_name_lower"))
						},
						async applyUpdate() {
							throw new Error("unused")
						},
					},
					servicePrices: {
						async create() {
							calls.priceCreated = true
							throw new Error("must not be called")
						},
					},
				}

				const service = new CreateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), baseRequest)
				expect(calls.priceCreated).toBe(false)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when already aborted", async () => {
				const calls = { txCount: 0 }
				const controller = new AbortController()
				controller.abort()

				const service = new CreateServiceCatalogService(makeUow({} as ServiceCatalogUnitOfWorkRepos, calls))
				const result = await service.execute(makeCtx(controller.signal), baseRequest)
				expect(calls.txCount).toBe(0)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
			})

			test("propagates UnexpectedError when initial price insert fails", async () => {
				const calls = { txCount: 0 }
				const repos: ServiceCatalogUnitOfWorkRepos = {
					serviceCategories: {
						async findById() {
							throw new Error("unused")
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							return ok(activeCategory)
						},
						async findByIdsForUpdate() {
							throw new Error("unused")
						},
						async findScopeForReorderForUpdate() {
							throw new Error("unused")
						},
						async findMaxDisplayOrderByParent() {
							throw new Error("unused")
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
						async applyDisplayOrders() {
							throw new Error("unused")
						},
					},
					serviceCatalogs: {
						async findByIdForUpdate() {
							throw new Error("unused")
						},
						async create(_ctx, data) {
							return ok({
								id: 42,
								...data,
								createdAt: "2026-01-01T00:00:00.000Z",
								updatedAt: "2026-01-01T00:00:00.000Z",
							})
						},
						async applyUpdate() {
							throw new Error("unused")
						},
					},
					servicePrices: {
						async create() {
							return err(new UnexpectedError("price insert failed", null))
						},
					},
				}

				const service = new CreateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), baseRequest)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
