import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogRecord } from "src/module/clinic-settings/domain/service-catalog.domain"
import { ListServiceCatalogsService } from "src/module/clinic-settings/use-case/query/list-service-catalogs/list-service-catalogs.service"
import type { ListServiceCatalogsFilter } from "src/module/clinic-settings/use-case/query/service-catalog-read.repo"

const sampleRecord: ServiceCatalogRecord = {
	id: 1,
	serviceName: "General Checkup",
	serviceCategoryId: 1,
	categoryCode: "CONSULTATION",
	description: "Routine exam",
	serviceDurationMinutes: 30,
	preBufferMinutes: 0,
	postBufferMinutes: 5,
	requiresAppointment: true,
	requiresVeterinarian: true,
	isTaxable: true,
	status: "ACTIVE",
	displayOrder: 10,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
}

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

describe("ListServiceCatalogsService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("forwards filters and returns service catalogs", async () => {
				const state: { captured: ListServiceCatalogsFilter | null } = { captured: null }
				const service = new ListServiceCatalogsService({
					async list(_ctx, filter) {
						state.captured = filter
						return ok([sampleRecord])
					},
					async findById() {
						throw new Error("unused")
					},
				})

				const result = await service.execute(makeCtx(new AbortController().signal), { categoryId: 1, status: "ACTIVE" })
				expect(result.isOk()).toBe(true)
				expect(result._unsafeUnwrap()).toEqual([sampleRecord])
				expect(state.captured).toEqual({ categoryId: 1, status: "ACTIVE" })
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before calling repo when signal is already aborted", async () => {
				let called = false
				const controller = new AbortController()
				controller.abort()

				const service = new ListServiceCatalogsService({
					async list() {
						called = true
						return ok([])
					},
					async findById() {
						throw new Error("unused")
					},
				})

				const result = await service.execute(makeCtx(controller.signal), { categoryId: null, status: null })
				expect(called).toBe(false)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
			})

			test("propagates UnexpectedError from repository", async () => {
				const service = new ListServiceCatalogsService({
					async list() {
						return err(new UnexpectedError("boom", null))
					},
					async findById() {
						throw new Error("unused")
					},
				})

				const result = await service.execute(makeCtx(new AbortController().signal), { categoryId: null, status: null })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
