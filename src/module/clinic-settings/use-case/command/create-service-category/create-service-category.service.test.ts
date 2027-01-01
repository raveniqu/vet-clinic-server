import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { NormalizedNewServiceCategoryData, ServiceCategoryDbSnapshot, ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryRepository, ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"
import { CreateServiceCategoryService } from "./create-service-category.service"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

const rootParent: ServiceCategoryDbSnapshot = {
	id: 1,
	code: "CONSULTATION",
	name: "บริการตรวจและให้คำปรึกษา",
	description: null,
	parentCategoryId: null,
	isCustom: false,
	displayOrder: 10,
}

const customParent: ServiceCategoryDbSnapshot = {
	id: 20,
	code: null,
	name: "ตรวจเฉพาะทาง",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	displayOrder: 15,
}

const createdRecord: ServiceCategoryRecord = {
	id: 25,
	code: null,
	name: "คลินิกโรคผิวหนัง",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	displayOrder: 10,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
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
			return ok(rootParent)
		},
		async findByIdsForUpdate() {
			throw new Error("unused")
		},
		async findScopeForReorderForUpdate() {
			throw new Error("unused")
		},
		async findMaxDisplayOrderByParent() {
			return ok(null)
		},
		async hasLinkedServiceCatalogs() {
			return ok(false)
		},
		async create() {
			return ok(createdRecord)
		},
		async applyUpdate() {
			return ok(undefined)
		},
		async applyDisplayOrders() {
			return ok(undefined)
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

describe("CreateServiceCategoryService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("normalizes input, locks parent, auto-appends displayOrder, and creates custom subcategory", async () => {
				const receivedData: NormalizedNewServiceCategoryData[] = []
				const { uow } = makeFakeUow({
					async findMaxDisplayOrderByParent() {
						return ok(20)
					},
					async create(_ctx, data) {
						receivedData.push(data)
						return ok({ ...createdRecord, displayOrder: data.displayOrder })
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "  คลินิกโรคผิวหนัง  ",
					description: "   ",
					parentCategoryId: 1,
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.displayOrder).toBe(30)
				}
				expect(receivedData).toEqual([
					{
						name: "คลินิกโรคผิวหนัง",
						description: null,
						parentCategoryId: 1,
						isCustom: true,
						displayOrder: 30,
					},
				])
			})

			test("starts displayOrder at 10 when parent has no existing subcategories", async () => {
				const receivedData: NormalizedNewServiceCategoryData[] = []
				const { uow } = makeFakeUow({
					async create(_ctx, data) {
						receivedData.push(data)
						return ok(createdRecord)
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 1,
				})

				expect(result.isOk()).toBe(true)
				expect(receivedData[0]?.displayOrder).toBe(10)
			})
		})

		describe("Unhappy cases", () => {
			test("returns DomainValidationError without opening transaction on blank name", async () => {
				const { uow, getUowCalls } = makeFakeUow()
				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "   ",
					parentCategoryId: 1,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
				expect(getUowCalls()).toBe(0)
			})

			test("returns NotFoundError when parent category does not exist", async () => {
				let createCalled = false
				const { uow } = makeFakeUow({
					async findByIdForUpdate() {
						return ok(null)
					},
					async create() {
						createCalled = true
						return ok(createdRecord)
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 999,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
					expect(result.error.message).toBe("Parent service category not found.")
				}
				expect(createCalled).toBe(false)
			})

			test("returns DomainValidationError when parent is a custom subcategory", async () => {
				let createCalled = false
				const { uow } = makeFakeUow({
					async findByIdForUpdate() {
						return ok(customParent)
					},
					async create() {
						createCalled = true
						return ok(createdRecord)
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 20,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Parent category must be a standard root category.")
				}
				expect(createCalled).toBe(false)
			})

			test("returns DomainValidationError when sibling display_order reaches SMALLINT max", async () => {
				let createCalled = false
				const { uow } = makeFakeUow({
					async findMaxDisplayOrderByParent() {
						return ok(32767)
					},
					async create() {
						createCalled = true
						return ok(createdRecord)
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 1,
				})

				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(createCalled).toBe(false)
			})

			test("propagates ConflictError on duplicate category name", async () => {
				const { uow } = makeFakeUow({
					async create() {
						return err(new ConflictError("A service category with this name already exists.", "uq_service_categories_name_lower"))
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 1,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(ConflictError)
					expect(result.error.message).toBe("A service category with this name already exists.")
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening transaction when already aborted", async () => {
				const { uow, getUowCalls } = makeFakeUow()
				const controller = new AbortController()
				controller.abort("disconnected")

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(controller.signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 1,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(getUowCalls()).toBe(0)
			})

			test("returns RequestAbortedError after parent lookup if signal aborted mid-flight", async () => {
				const controller = new AbortController()
				let createCalled = false
				const { uow } = makeFakeUow({
					async findByIdForUpdate() {
						controller.abort("disconnected")
						return ok(rootParent)
					},
					async create() {
						createCalled = true
						return ok(createdRecord)
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(controller.signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 1,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(createCalled).toBe(false)
			})

			test("propagates UnexpectedError from repository", async () => {
				const { uow } = makeFakeUow({
					async create() {
						return err(new UnexpectedError("DB down", null))
					},
				})

				const service = new CreateServiceCategoryService(uow)
				const result = await service.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					parentCategoryId: 1,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
