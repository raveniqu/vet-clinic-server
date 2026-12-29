import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServiceCatalogColumnChanges, ServiceCatalogDbSnapshot } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServiceCatalogUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-catalog.repo"
import type { ServiceCategoryDbSnapshot } from "src/module/clinic-settings/domain/service-category.domain"
import { UpdateServiceCatalogService } from "src/module/clinic-settings/use-case/command/update-service-catalog/update-service-catalog.service"

const existingCatalog: ServiceCatalogDbSnapshot = {
	id: 10,
	serviceName: "General Exam",
	serviceCategoryId: 12,
	description: "Checkup",
	serviceDurationMinutes: 30,
	preBufferMinutes: 0,
	postBufferMinutes: 5,
	requiresAppointment: true,
	requiresVeterinarian: true,
	isTaxable: true,
	status: "ACTIVE",
}

const activeCategory: ServiceCategoryDbSnapshot = {
	id: 2,
	code: "HEALTH_CHECK",
	name: "Health Check",
	description: null,
	parentCategoryId: null,
	isCustom: false,
	isActive: true,
	displayOrder: 20,
}

const inactiveCategory: ServiceCategoryDbSnapshot = {
	id: 13,
	code: null,
	name: "Retired Other",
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

const sameAsExisting = {
	id: existingCatalog.id,
	serviceName: existingCatalog.serviceName,
	serviceCategoryId: existingCatalog.serviceCategoryId,
	description: existingCatalog.description,
	serviceDurationMinutes: existingCatalog.serviceDurationMinutes,
	preBufferMinutes: existingCatalog.preBufferMinutes,
	postBufferMinutes: existingCatalog.postBufferMinutes,
	requiresAppointment: existingCatalog.requiresAppointment,
	requiresVeterinarian: existingCatalog.requiresVeterinarian,
	isTaxable: existingCatalog.isTaxable,
	status: existingCatalog.status,
}

describe("UpdateServiceCatalogService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("skips DB write on total no-op without checking category activity", async () => {
				const calls = { txCount: 0, categoryLookup: false, applyCalled: false }
				const repos: ServiceCatalogUnitOfWorkRepos = {
					serviceCategories: {
						async findById() {
							calls.categoryLookup = true
							return ok(null)
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							calls.categoryLookup = true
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
							return ok(existingCatalog)
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							calls.applyCalled = true
							return ok(undefined)
						},
					},
					servicePrices: {
						async create() {
							throw new Error("unused")
						},
					},
				}

				const service = new UpdateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), sameAsExisting)
				expect(result.isOk()).toBe(true)
				expect(calls.categoryLookup).toBe(false)
				expect(calls.applyCalled).toBe(false)
			})

			test("allows editing fields while keeping already-assigned inactive category", async () => {
				const calls = { txCount: 0, categoryLookup: false, capturedChanges: null as ServiceCatalogColumnChanges | null }
				const repos: ServiceCatalogUnitOfWorkRepos = {
					serviceCategories: {
						async findById() {
							calls.categoryLookup = true
							return ok(inactiveCategory)
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							calls.categoryLookup = true
							return ok(inactiveCategory)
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
							return ok(existingCatalog)
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate(_ctx, _id, changes) {
							calls.capturedChanges = changes
							return ok(undefined)
						},
					},
					servicePrices: {
						async create() {
							throw new Error("unused")
						},
					},
				}

				const service = new UpdateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), {
					...sameAsExisting,
					serviceName: "Renamed Exam",
					status: "DISCONTINUED",
				})
				expect(result.isOk()).toBe(true)
				expect(calls.categoryLookup).toBe(false)
				expect(calls.capturedChanges).toEqual({ serviceName: "Renamed Exam", status: "DISCONTINUED" })
			})

			test("validates new active category when service_category_id changes", async () => {
				const calls = { txCount: 0, capturedChanges: null as ServiceCatalogColumnChanges | null }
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
							return ok(existingCatalog)
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate(_ctx, _id, changes) {
							calls.capturedChanges = changes
							return ok(undefined)
						},
					},
					servicePrices: {
						async create() {
							throw new Error("unused")
						},
					},
				}

				const service = new UpdateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), {
					...sameAsExisting,
					serviceCategoryId: activeCategory.id,
				})
				expect(result.isOk()).toBe(true)
				expect(calls.capturedChanges).toEqual({ serviceCategoryId: activeCategory.id })
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when catalog does not exist", async () => {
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
							throw new Error("unused")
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
							return ok(null)
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							throw new Error("unused")
						},
					},
					servicePrices: {
						async create() {
							throw new Error("unused")
						},
					},
				}

				const service = new UpdateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), sameAsExisting)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(result._unsafeUnwrapErr().message).toBe("Service catalog not found.")
			})

			test("returns NotFoundError when moving to a missing category and DomainValidationError when moving to an inactive category", async () => {
				const calls = { txCount: 0 }
				const makeRepos = (category: ServiceCategoryDbSnapshot | null): ServiceCatalogUnitOfWorkRepos => ({
					serviceCategories: {
						async findById() {
							throw new Error("unused")
						},
						async findByIds() {
							throw new Error("unused")
						},
						async findByIdForUpdate() {
							return ok(category)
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
							return ok(existingCatalog)
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							throw new Error("must not be called")
						},
					},
					servicePrices: {
						async create() {
							throw new Error("unused")
						},
					},
				})

				const missingRes = await new UpdateServiceCatalogService(makeUow(makeRepos(null), calls)).execute(makeCtx(new AbortController().signal), {
					...sameAsExisting,
					serviceCategoryId: 999,
				})
				expect(missingRes._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(missingRes._unsafeUnwrapErr().message).toBe("Service category not found.")

				const inactiveRes = await new UpdateServiceCatalogService(makeUow(makeRepos(inactiveCategory), calls)).execute(makeCtx(new AbortController().signal), {
					...sameAsExisting,
					serviceCategoryId: inactiveCategory.id,
				})
				expect(inactiveRes._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(inactiveRes._unsafeUnwrapErr().message).toBe("Service category must be active.")
			})

			test("propagates ConflictError from applyUpdate", async () => {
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
							throw new Error("unused")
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
							return ok(existingCatalog)
						},
						async create() {
							throw new Error("unused")
						},
						async applyUpdate() {
							return err(new ConflictError("A service catalog with this name already exists in this category.", "uq_service_catalogs_category_name_lower"))
						},
					},
					servicePrices: {
						async create() {
							throw new Error("unused")
						},
					},
				}

				const service = new UpdateServiceCatalogService(makeUow(repos, calls))
				const result = await service.execute(makeCtx(new AbortController().signal), {
					...sameAsExisting,
					serviceName: "Duplicate Name",
				})
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when aborted", async () => {
				const calls = { txCount: 0 }
				const controller = new AbortController()
				controller.abort()

				const service = new UpdateServiceCatalogService(makeUow({} as ServiceCatalogUnitOfWorkRepos, calls))
				const result = await service.execute(makeCtx(controller.signal), sameAsExisting)
				expect(calls.txCount).toBe(0)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
			})
		})
	})
})
