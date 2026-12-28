import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ServiceCategoryColumnChanges, ServiceCategoryDbSnapshot } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryRepository, ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"
import { UpdateServiceCategoryService } from "./update-service-category.service"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

const rootCategory: ServiceCategoryDbSnapshot = {
	id: 1,
	code: "CONSULTATION",
	name: "บริการตรวจและให้คำปรึกษา",
	description: "รายละเอียดเดิม",
	parentCategoryId: null,
	isCustom: false,
	isActive: true,
	displayOrder: 10,
}

const otherRootCategory: ServiceCategoryDbSnapshot = {
	id: 2,
	code: "HEALTH_CHECK",
	name: "บริการตรวจสุขภาพ",
	description: null,
	parentCategoryId: null,
	isCustom: false,
	isActive: true,
	displayOrder: 20,
}

const customCategory: ServiceCategoryDbSnapshot = {
	id: 20,
	code: null,
	name: "ตรวจเฉพาะทาง",
	description: "เฉพาะทาง",
	parentCategoryId: 1,
	isCustom: true,
	isActive: true,
	displayOrder: 15,
}

const otherCustomCategory: ServiceCategoryDbSnapshot = {
	id: 21,
	code: null,
	name: "คลินิกตา",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	isActive: true,
	displayOrder: 16,
}

const ALL_FIXTURES = new Map<number, ServiceCategoryDbSnapshot>([
	[1, rootCategory],
	[2, otherRootCategory],
	[20, customCategory],
	[21, otherCustomCategory],
])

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
			throw new Error("unused")
		},
		async findByIdsForUpdate(_ctx, ids) {
			const rows: ServiceCategoryDbSnapshot[] = []
			for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
				const row = ALL_FIXTURES.get(id)
				if (row !== undefined) {
					rows.push(row)
				}
			}
			return ok(rows)
		},
		async findScopeForReorderForUpdate() {
			throw new Error("unused")
		},
		async findMaxDisplayOrderByParent() {
			return ok(20)
		},
		async create() {
			throw new Error("unused")
		},
		async applyUpdate() {
			return ok(undefined)
		},
		async applyDisplayOrders() {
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

describe("UpdateServiceCategoryService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("skips applyUpdate on total no-op and preserves displayOrder", async () => {
				let applyCalled = false
				let maxOrderCalled = false
				const { uow } = makeFakeUow({
					async findMaxDisplayOrderByParent() {
						maxOrderCalled = true
						return ok(20)
					},
					async applyUpdate() {
						applyCalled = true
						return ok(undefined)
					},
				})

				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: "  ตรวจเฉพาะทาง  ",
					description: "  เฉพาะทาง  ",
					parentCategoryId: 1,
					isActive: true,
				})

				expect(result.isOk()).toBe(true)
				expect(applyCalled).toBe(false)
				expect(maxOrderCalled).toBe(false)
			})

			test("updates allowed fields on standard root without looking up max sibling displayOrder", async () => {
				const recorded: ServiceCategoryColumnChanges[] = []
				const lockCalls: number[][] = []
				const { uow } = makeFakeUow({
					async findByIdsForUpdate(_ctx, ids) {
						lockCalls.push([...ids])
						return ok([rootCategory])
					},
					async applyUpdate(_ctx, _id, changes) {
						recorded.push(changes)
						return ok(undefined)
					},
				})

				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 1,
					name: "ตรวจทั่วไปใหม่",
					description: "   ",
					parentCategoryId: null,
					isActive: true,
				})

				expect(result.isOk()).toBe(true)
				expect(lockCalls).toEqual([[1]])
				expect(recorded).toEqual([{ name: "ตรวจทั่วไปใหม่", description: null }])
			})

			test("reparents custom subcategory to another standard root and auto-appends to bottom of new parent", async () => {
				const recorded: ServiceCategoryColumnChanges[] = []
				const lockCalls: number[][] = []
				const { uow } = makeFakeUow({
					async findByIdsForUpdate(_ctx, ids) {
						lockCalls.push([...ids])
						return ok([otherRootCategory, customCategory])
					},
					async findMaxDisplayOrderByParent(_ctx, parentId) {
						expect(parentId).toBe(2)
						return ok(40)
					},
					async applyUpdate(_ctx, _id, changes) {
						recorded.push(changes)
						return ok(undefined)
					},
				})

				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 2,
					isActive: false,
				})

				expect(result.isOk()).toBe(true)
				expect(lockCalls).toEqual([[20, 2]])
				expect(recorded).toEqual([{ parentCategoryId: 2, isActive: false, displayOrder: 50 }])
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when target category does not exist", async () => {
				const { uow } = makeFakeUow()
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 999,
					name: "X",
					description: null,
					parentCategoryId: 1,
					isActive: true,
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(result._unsafeUnwrapErr().message).toBe("Service category not found.")
			})

			test("returns NotFoundError when reparenting target parent does not exist", async () => {
				const { uow } = makeFakeUow()
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 999,
					isActive: true,
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(result._unsafeUnwrapErr().message).toBe("Parent service category not found.")
			})

			test("returns DomainValidationError on invalid root/custom invariants and cap overflow", async () => {
				let maxOrderLookups = 0
				const { uow } = makeFakeUow({
					async findMaxDisplayOrderByParent() {
						maxOrderLookups++
						return ok(32767)
					},
				})
				const service = new UpdateServiceCategoryService(uow)

				const deactivateRoot = await service.execute(makeCtx(new AbortController().signal), {
					id: 1,
					name: rootCategory.name,
					description: rootCategory.description,
					parentCategoryId: null,
					isActive: false,
				})
				expect(deactivateRoot._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)

				const reparentRoot = await service.execute(makeCtx(new AbortController().signal), {
					id: 1,
					name: rootCategory.name,
					description: rootCategory.description,
					parentCategoryId: 2,
					isActive: true,
				})
				expect(reparentRoot._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(reparentRoot._unsafeUnwrapErr().message).toBe("Standard root category cannot have a parent category.")

				const nullParentCustom = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: null,
					isActive: true,
				})
				expect(nullParentCustom._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)

				const selfParent = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 20,
					isActive: true,
				})
				expect(selfParent._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)

				const customParent = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 21,
					isActive: true,
				})
				expect(customParent._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(customParent._unsafeUnwrapErr().message).toBe("Parent category must be a standard root category.")
				expect(maxOrderLookups).toBe(0)

				const capOverflow = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 2,
					isActive: true,
				})
				expect(capOverflow._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(maxOrderLookups).toBe(1)
			})

			test("propagates ConflictError on duplicate category name", async () => {
				const { uow } = makeFakeUow({
					async applyUpdate() {
						return err(new ConflictError("A service category with this name already exists.", "uq_service_categories_name_lower"))
					},
				})
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: "ชื่อซ้ำ",
					description: customCategory.description,
					parentCategoryId: 1,
					isActive: true,
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening transaction when already aborted", async () => {
				const { uow, getUowCalls } = makeFakeUow()
				const controller = new AbortController()
				controller.abort("disconnected")
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(controller.signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 1,
					isActive: true,
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(getUowCalls()).toBe(0)
			})

			test("returns RequestAbortedError before applyUpdate when signal aborts after read", async () => {
				const controller = new AbortController()
				let applyCalled = false
				const { uow } = makeFakeUow({
					async findByIdsForUpdate() {
						controller.abort("disconnected")
						return ok([rootCategory, customCategory])
					},
					async applyUpdate() {
						applyCalled = true
						return ok(undefined)
					},
				})
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(controller.signal), {
					id: 20,
					name: "ชื่อใหม่",
					description: customCategory.description,
					parentCategoryId: 1,
					isActive: true,
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(applyCalled).toBe(false)
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeUow({
					async applyUpdate() {
						return err(new UnexpectedError("DB fail", null))
					},
				})
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: "ชื่อใหม่",
					description: customCategory.description,
					parentCategoryId: 1,
					isActive: true,
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
