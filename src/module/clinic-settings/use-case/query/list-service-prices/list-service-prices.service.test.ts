import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServicePriceRecord } from "src/module/clinic-settings/domain/service-price.domain"
import { ListServicePricesService } from "src/module/clinic-settings/use-case/query/list-service-prices/list-service-prices.service"
import type { ListServicePricesFilter } from "src/module/clinic-settings/use-case/query/service-price-read.repo"

const sampleRecord: ServicePriceRecord = {
	id: 1,
	serviceCatalogId: 10,
	unitPrice: 450.5,
	priceReason: "Standard",
	effectiveFrom: "2026-06-01T00:00:00.000Z",
	effectiveTo: null,
	status: "ACTIVE",
	createdAt: "2026-06-01T00:00:00.000Z",
	updatedAt: "2026-06-01T00:00:00.000Z",
}

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

describe("ListServicePricesService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("passes filters to read repository and returns list", async () => {
				const received: ListServicePricesFilter[] = []
				const service = new ListServicePricesService({
					async list(_ctx, filter) {
						received.push(filter)
						return ok([sampleRecord])
					},
				})

				const res = await service.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 10,
					status: "ACTIVE",
				})
				expect(res._unsafeUnwrap()).toEqual([sampleRecord])
				expect(received).toEqual([{ serviceCatalogId: 10, status: "ACTIVE" }])
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before calling repo when already aborted", async () => {
				let called = false
				const controller = new AbortController()
				controller.abort()
				const service = new ListServicePricesService({
					async list() {
						called = true
						return ok([])
					},
				})

				const res = await service.execute(makeCtx(controller.signal), { serviceCatalogId: null, status: null })
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
				expect(called).toBe(false)
			})

			test("propagates UnexpectedError from read repo", async () => {
				const service = new ListServicePricesService({
					async list() {
						return err(new UnexpectedError("DB down", null))
					},
				})

				const res = await service.execute(makeCtx(new AbortController().signal), { serviceCatalogId: null, status: null })
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
