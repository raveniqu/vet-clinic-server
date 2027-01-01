import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoriesReadRepository } from "src/module/clinic-settings/use-case/query/service-category-read.repo"
import { ListServiceCategoriesService } from "./list-service-categories.service"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

const sampleRoot: ServiceCategoryRecord = {
	id: 1,
	code: "CONSULTATION",
	name: "บริการตรวจและให้คำปรึกษา",
	description: "ตรวจอาการเจ็บป่วยทั่วไป",
	parentCategoryId: null,
	isCustom: false,
	displayOrder: 10,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
}

const sampleChild: ServiceCategoryRecord = {
	id: 12,
	code: null,
	name: "คลินิกโรคผิวหนัง",
	description: null,
	parentCategoryId: 1,
	isCustom: true,
	displayOrder: 10,
	createdAt: "2026-01-02T00:00:00.000Z",
	updatedAt: "2026-01-02T00:00:00.000Z",
}

describe("ListServiceCategoriesService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns 2-level nested tree built from flat read repo rows", async () => {
				const repo: ServiceCategoriesReadRepository = {
					async list() {
						return ok([sampleRoot, sampleChild])
					},
				}

				const service = new ListServiceCategoriesService(repo)
				const result = await service.execute(makeCtx(new AbortController().signal))

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual([
						{
							...sampleRoot,
							subcategories: [sampleChild],
						},
					])
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError without calling repo when signal already aborted", async () => {
				let called = false
				const repo: ServiceCategoriesReadRepository = {
					async list() {
						called = true
						return ok([])
					},
				}

				const controller = new AbortController()
				controller.abort("disconnected")
				const service = new ListServiceCategoriesService(repo)
				const result = await service.execute(makeCtx(controller.signal))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(called).toBe(false)
			})

			test("propagates UnexpectedError from read repo", async () => {
				const repo: ServiceCategoriesReadRepository = {
					async list() {
						return err(new UnexpectedError("DB failed", null))
					},
				}

				const service = new ListServiceCategoriesService(repo)
				const result = await service.execute(makeCtx(new AbortController().signal))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(UnexpectedError)
				}
			})
		})
	})
})
