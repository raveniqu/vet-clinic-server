import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogRecord } from "src/module/clinic-settings/domain/service-catalog.domain"
import { GetServiceCatalogService } from "src/module/clinic-settings/use-case/query/get-service-catalog/get-service-catalog.service"

const sampleRecord: ServiceCatalogRecord = {
	id: 7,
	serviceName: "Dental Scaling",
	serviceCategoryId: 6,
	categoryCode: "DENTAL",
	description: null,
	serviceDurationMinutes: 60,
	preBufferMinutes: 10,
	postBufferMinutes: 15,
	requiresAppointment: true,
	requiresVeterinarian: true,
	isTaxable: true,
	status: "ACTIVE",
	displayOrder: 20,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
}

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

describe("GetServiceCatalogService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns matching service catalog", async () => {
				const state: { capturedId: number | null } = { capturedId: null }
				const service = new GetServiceCatalogService({
					async list() {
						throw new Error("unused")
					},
					async findById(_ctx, id) {
						state.capturedId = id
						return ok(sampleRecord)
					},
				})

				const result = await service.execute(makeCtx(new AbortController().signal), { id: 7 })
				expect(state.capturedId).toBe(7)
				expect(result._unsafeUnwrap()).toEqual(sampleRecord)
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when repository returns null", async () => {
				const service = new GetServiceCatalogService({
					async list() {
						throw new Error("unused")
					},
					async findById() {
						return ok(null)
					},
				})

				const result = await service.execute(makeCtx(new AbortController().signal), { id: 999 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				expect(result._unsafeUnwrapErr().message).toBe("Service catalog not found.")
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before calling repo when aborted", async () => {
				let called = false
				const controller = new AbortController()
				controller.abort()

				const service = new GetServiceCatalogService({
					async list() {
						throw new Error("unused")
					},
					async findById() {
						called = true
						return ok(null)
					},
				})

				const result = await service.execute(makeCtx(controller.signal), { id: 7 })
				expect(called).toBe(false)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
			})

			test("propagates UnexpectedError from repository", async () => {
				const service = new GetServiceCatalogService({
					async list() {
						throw new Error("unused")
					},
					async findById() {
						return err(new UnexpectedError("db down", null))
					},
				})

				const result = await service.execute(makeCtx(new AbortController().signal), { id: 7 })
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
