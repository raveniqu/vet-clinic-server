import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServiceCategoryDbSnapshot, ServiceCategoryDisplayOrderUpdate } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryRepository, ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"
import { ReorderServiceCategoriesService } from "./reorder-service-categories.service"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

const root1: ServiceCategoryDbSnapshot = {
	id: 1,
	code: "CONSULTATION",
	name: "Consultation",
	description: null,
	parentCategoryId: null,
	isCustom: false,
	displayOrder: 10,
}

const root2: ServiceCategoryDbSnapshot = {
	id: 2,
	code: "HEALTH_CHECK",
	name: "Health Check",
	description: null,
	parentCategoryId: null,
	isCustom: false,
	displayOrder: 20,
}

const sub1: ServiceCategoryDbSnapshot = {
	id: 20,
	code: null,
	name: "Sub 1",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	displayOrder: 10,
}

const sub2: ServiceCategoryDbSnapshot = {
	id: 21,
	code: null,
	name: "Sub 2",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	displayOrder: 20,
}

function makeFakeUow(repoOverrides?: Partial<ServiceCategoryRepository>) {
	let uowCalls = 0
	const repo: ServiceCategoryRepository = {
		async findById() {
			throw new Error("unused")
		},
		async findByIds() {
			return ok([])
		},
		async findByIdForUpdate() {
			throw new Error("unused")
		},
		async findByIdsForUpdate() {
			throw new Error("unused")
		},
		async findScopeForReorderForUpdate(_ctx, parentCategoryId) {
			if (parentCategoryId === null) {
				return ok({ parent: null, siblings: [root1, root2] })
			}
			if (parentCategoryId === 1) {
				return ok({ parent: root1, siblings: [sub1, sub2] })
			}
			if (parentCategoryId === 20) {
				return ok({ parent: sub1, siblings: [] })
			}
			return ok({ parent: null, siblings: [] })
		},
		async findMaxDisplayOrderByParent() {
			throw new Error("unused")
		},
		async hasLinkedServiceCatalogs() {
			throw new Error("unused")
		},
		async create() {
			throw new Error("unused")
		},
		async applyUpdate() {
			throw new Error("unused")
		},
		async applyDisplayOrders() {
			return ok(undefined)
		},
		async deleteById() {
			throw new Error("unused")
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

describe("ReorderServiceCategoriesService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("reorders root categories and persists only changed rows", async () => {
				const recorded: ServiceCategoryDisplayOrderUpdate[][] = []
				const { uow } = makeFakeUow({
					async applyDisplayOrders(_ctx, updates) {
						recorded.push([...updates])
						return ok(undefined)
					},
				})

				const service = new ReorderServiceCategoriesService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: null,
					sortedIds: [2, 1],
				})

				expect(result.isOk()).toBe(true)
				expect(recorded).toEqual([
					[
						{ id: 2, displayOrder: 10 },
						{ id: 1, displayOrder: 20 },
					],
				])
			})

			test("skips applyDisplayOrders on no-op order", async () => {
				let applyCalled = false
				const { uow } = makeFakeUow({
					async applyDisplayOrders() {
						applyCalled = true
						return ok(undefined)
					},
				})

				const service = new ReorderServiceCategoriesService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: 1,
					sortedIds: [20, 21],
				})

				expect(result.isOk()).toBe(true)
				expect(applyCalled).toBe(false)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects duplicate IDs before opening transaction", async () => {
				const { uow, getUowCalls } = makeFakeUow()
				const service = new ReorderServiceCategoriesService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: null,
					sortedIds: [1, 1],
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(getUowCalls()).toBe(0)
			})

			test("returns NotFoundError when non-null parent does not exist and DomainValidationError when parent is custom", async () => {
				const { uow } = makeFakeUow()
				const service = new ReorderServiceCategoriesService(uow)

				const missing = await service.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: 999,
					sortedIds: [20],
				})
				expect(missing._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)

				const custom = await service.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: 20,
					sortedIds: [21],
				})
				expect(custom._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("returns NotFoundError when an out-of-scope ID does not exist in DB and DomainValidationError when it belongs to another parent", async () => {
				const { uow: uowMissing } = makeFakeUow({
					async findByIds() {
						return ok([])
					},
				})
				const missingRes = await new ReorderServiceCategoriesService(uowMissing).execute(makeCtx(new AbortController().signal), {
					parentCategoryId: 1,
					sortedIds: [20, 999],
				})
				expect(missingRes._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)

				const { uow: uowWrongParent } = makeFakeUow({
					async findByIds() {
						return ok([root2])
					},
				})
				const wrongParentRes = await new ReorderServiceCategoriesService(uowWrongParent).execute(makeCtx(new AbortController().signal), {
					parentCategoryId: 1,
					sortedIds: [20, 2],
				})
				expect(wrongParentRes._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("returns DomainValidationError when sibling set is incomplete", async () => {
				const { uow } = makeFakeUow()
				const result = await new ReorderServiceCategoriesService(uow).execute(makeCtx(new AbortController().signal), {
					parentCategoryId: 1,
					sortedIds: [20],
				})
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening transaction and before writing", async () => {
				const controller = new AbortController()
				controller.abort()
				const { uow, getUowCalls } = makeFakeUow()
				const preAbort = await new ReorderServiceCategoriesService(uow).execute(makeCtx(controller.signal), {
					parentCategoryId: null,
					sortedIds: [2, 1],
				})
				expect(preAbort._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(getUowCalls()).toBe(0)

				const midController = new AbortController()
				let applyCalled = false
				const { uow: midUow } = makeFakeUow({
					async findScopeForReorderForUpdate() {
						midController.abort()
						return ok({ parent: null, siblings: [root1, root2] })
					},
					async applyDisplayOrders() {
						applyCalled = true
						return ok(undefined)
					},
				})
				const midAbort = await new ReorderServiceCategoriesService(midUow).execute(makeCtx(midController.signal), {
					parentCategoryId: null,
					sortedIds: [2, 1],
				})
				expect(midAbort._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(applyCalled).toBe(false)
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeUow({
					async applyDisplayOrders() {
						return err(new UnexpectedError("DB down", null))
					},
				})
				const result = await new ReorderServiceCategoriesService(uow).execute(makeCtx(new AbortController().signal), {
					parentCategoryId: null,
					sortedIds: [2, 1],
				})
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
