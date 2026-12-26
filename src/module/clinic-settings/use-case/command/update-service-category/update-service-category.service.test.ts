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

function makeFakeUow(repoOverrides?: Partial<ServiceCategoryRepository>) {
	let uowCalls = 0
	const repo: ServiceCategoryRepository = {
		async findById(_ctx, id) {
			if (id === 1) {
				return ok(rootCategory)
			}
			if (id === 2) {
				return ok(otherRootCategory)
			}
			if (id === 21) {
				return ok(otherCustomCategory)
			}
			return ok(null)
		},
		async findByIdForUpdate(_ctx, id) {
			if (id === 1) {
				return ok(rootCategory)
			}
			if (id === 20) {
				return ok(customCategory)
			}
			return ok(null)
		},
		async create() {
			throw new Error("unused")
		},
		async applyUpdate() {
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
			test("skips applyUpdate on total no-op", async () => {
				let applyCalled = false
				const { uow } = makeFakeUow({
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
					displayOrder: 15,
					isActive: true,
				})

				expect(result.isOk()).toBe(true)
				expect(applyCalled).toBe(false)
			})

			test("updates allowed fields on standard root without looking up a parent", async () => {
				const recorded: ServiceCategoryColumnChanges[] = []
				let parentLookups = 0
				const { uow } = makeFakeUow({
					async findById() {
						parentLookups++
						return ok(null)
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
					displayOrder: 12,
					isActive: true,
				})

				expect(result.isOk()).toBe(true)
				expect(parentLookups).toBe(0)
				expect(recorded).toEqual([{ name: "ตรวจทั่วไปใหม่", description: null, displayOrder: 12 }])
			})

			test("reparents custom subcategory to another standard root and toggles isActive off", async () => {
				const recorded: ServiceCategoryColumnChanges[] = []
				const { uow } = makeFakeUow({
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
					displayOrder: 30,
					isActive: false,
				})

				expect(result.isOk()).toBe(true)
				expect(recorded).toEqual([{ parentCategoryId: 2, displayOrder: 30, isActive: false }])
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
					displayOrder: 0,
					isActive: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
					expect(result.error.message).toBe("Service category not found.")
				}
			})

			test("returns DomainValidationError when trying to deactivate or reparent a standard root", async () => {
				const { uow } = makeFakeUow()
				const service = new UpdateServiceCategoryService(uow)

				const deactivateRes = await service.execute(makeCtx(new AbortController().signal), {
					id: 1,
					name: rootCategory.name,
					description: rootCategory.description,
					parentCategoryId: null,
					displayOrder: rootCategory.displayOrder,
					isActive: false,
				})
				expect(deactivateRes.isErr() && deactivateRes.error).toBeInstanceOf(DomainValidationError)

				const reparentRes = await service.execute(makeCtx(new AbortController().signal), {
					id: 1,
					name: rootCategory.name,
					description: rootCategory.description,
					parentCategoryId: 999,
					displayOrder: rootCategory.displayOrder,
					isActive: true,
				})
				expect(reparentRes.isErr() && reparentRes.error).toBeInstanceOf(DomainValidationError)
				if (reparentRes.isErr()) {
					expect(reparentRes.error.message).toBe("Standard root category cannot have a parent category.")
				}
			})

			test("returns DomainValidationError on null or self parent for custom subcategory without parent lookup", async () => {
				let parentLookups = 0
				const { uow } = makeFakeUow({
					async findById() {
						parentLookups++
						return ok(null)
					},
				})
				const service = new UpdateServiceCategoryService(uow)

				const nullRes = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: null,
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})
				expect(nullRes.isErr() && nullRes.error).toBeInstanceOf(DomainValidationError)

				const selfRes = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 20,
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})
				expect(selfRes.isErr() && selfRes.error).toBeInstanceOf(DomainValidationError)
				expect(parentLookups).toBe(0)
			})

			test("returns NotFoundError when target parent does not exist", async () => {
				const { uow } = makeFakeUow()
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 999,
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
					expect(result.error.message).toBe("Parent service category not found.")
				}
			})

			test("returns DomainValidationError when target parent is another custom subcategory", async () => {
				const { uow } = makeFakeUow()
				const service = new UpdateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					id: 20,
					name: customCategory.name,
					description: customCategory.description,
					parentCategoryId: 21,
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Parent category must be a standard root category.")
				}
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
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(ConflictError)
				}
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
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(getUowCalls()).toBe(0)
			})

			test("returns RequestAbortedError before applyUpdate when signal aborts after read", async () => {
				const controller = new AbortController()
				let applyCalled = false
				const { uow } = makeFakeUow({
					async findByIdForUpdate() {
						controller.abort("disconnected")
						return ok(customCategory)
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
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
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
					displayOrder: customCategory.displayOrder,
					isActive: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
