import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServiceCategoryDbSnapshot } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryRepository, ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"
import { DeleteServiceCategoryService } from "./delete-service-category.service"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

const rootCategory: ServiceCategoryDbSnapshot = {
	id: 1,
	code: "CONSULTATION",
	name: "Consultation",
	description: null,
	parentCategoryId: null,
	isCustom: false,
	displayOrder: 10,
}

const customCategory: ServiceCategoryDbSnapshot = {
	id: 20,
	code: null,
	name: "Dermatology",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	displayOrder: 10,
}

function makeFakeUow(repoOverrides?: Partial<ServiceCategoryRepository>) {
	let uowCalls = 0
	const repo: ServiceCategoryRepository = {
		async findById() {
			throw new Error("unused")
		},
		async findByIds() {
			throw new Error("unused")
		},
		async findByIdForUpdate() {
			return ok(customCategory)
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
		async hasLinkedServiceCatalogs() {
			return ok(false)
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
		async deleteById() {
			return ok(undefined)
		},
		...repoOverrides,
	}

	const uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos> = {
		async run(work) {
			uowCalls++
			return work({ serviceCategories: repo })
		},
	}

	return {
		uow: uow,
		getUowCalls: () => uowCalls,
	}
}

describe("DeleteServiceCategoryService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("locks single row, verifies custom & unreferenced, and deletes subcategory", async () => {
				const deletedIds: number[] = []
				const { uow } = makeFakeUow({
					async deleteById(_ctx, id) {
						deletedIds.push(id)
						return ok(undefined)
					},
				})

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(new AbortController().signal), { id: 20 })
				expect(result.isOk()).toBe(true)
				expect(deletedIds).toEqual([20])
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when target category does not exist", async () => {
				let checkedCatalogs = false
				let deleteCalled = false
				const { uow } = makeFakeUow({
					async findByIdForUpdate() {
						return ok(null)
					},
					async hasLinkedServiceCatalogs() {
						checkedCatalogs = true
						return ok(false)
					},
					async deleteById() {
						deleteCalled = true
						return ok(undefined)
					},
				})

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(new AbortController().signal), { id: 999 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(result._unsafeUnwrapErr().message).toBe("Service category not found.")
				expect(checkedCatalogs).toBe(false)
				expect(deleteCalled).toBe(false)
			})

			test("returns DomainValidationError for standard root category", async () => {
				let checkedCatalogs = false
				let deleteCalled = false
				const { uow } = makeFakeUow({
					async findByIdForUpdate() {
						return ok(rootCategory)
					},
					async hasLinkedServiceCatalogs() {
						checkedCatalogs = true
						return ok(false)
					},
					async deleteById() {
						deleteCalled = true
						return ok(undefined)
					},
				})

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(new AbortController().signal), { id: 1 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(result._unsafeUnwrapErr().message).toBe("Standard root service category cannot be deleted.")
				expect(checkedCatalogs).toBe(false)
				expect(deleteCalled).toBe(false)
			})

			test("returns ConflictError when subcategory has linked service_catalogs", async () => {
				let deleteCalled = false
				const { uow } = makeFakeUow({
					async hasLinkedServiceCatalogs() {
						return ok(true)
					},
					async deleteById() {
						deleteCalled = true
						return ok(undefined)
					},
				})

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(new AbortController().signal), { id: 20 })
				const conflict = result._unsafeUnwrapErr()
				expect(conflict).toBeInstanceOf(ConflictError)
				expect(conflict.message).toBe("Service category cannot be deleted because it is used by one or more service catalogs.")
				expect(deleteCalled).toBe(false)
			})

			test("propagates ConflictError from deleteById on concurrent FK race", async () => {
				const { uow } = makeFakeUow({
					async deleteById() {
						return err(
							new ConflictError("Service category cannot be deleted because it is used by one or more service catalogs.", "service_catalogs_service_category_id_fkey")
						)
					},
				})

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(new AbortController().signal), { id: 20 })
				const conflict = result._unsafeUnwrapErr()
				expect(conflict).toBeInstanceOf(ConflictError)
				expect(conflict.message).toBe("Service category cannot be deleted because it is used by one or more service catalogs.")
				expect((conflict as ConflictError).constraint).toBe("service_catalogs_service_category_id_fkey")
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening transaction when already aborted", async () => {
				const { uow, getUowCalls } = makeFakeUow()
				const controller = new AbortController()
				controller.abort("disconnected")

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(controller.signal), { id: 20 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(getUowCalls()).toBe(0)
			})

			test("returns RequestAbortedError before deleteById when aborted mid-flight", async () => {
				const controller = new AbortController()
				let deleteCalled = false
				const { uow } = makeFakeUow({
					async hasLinkedServiceCatalogs() {
						controller.abort("disconnected")
						return ok(false)
					},
					async deleteById() {
						deleteCalled = true
						return ok(undefined)
					},
				})

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(controller.signal), { id: 20 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(deleteCalled).toBe(false)
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeUow({
					async deleteById() {
						return err(new UnexpectedError("DB fail", null))
					},
				})

				const result = await new DeleteServiceCategoryService(uow).execute(makeCtx(new AbortController().signal), { id: 20 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
