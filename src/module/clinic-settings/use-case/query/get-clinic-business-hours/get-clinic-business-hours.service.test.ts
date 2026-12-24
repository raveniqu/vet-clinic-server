import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicBusinessHourRecord, ClinicBusinessHoursReadRepository } from "src/module/clinic-settings/use-case/query/clinic-business-hours-read.repo"
import { GetClinicBusinessHoursService } from "./get-clinic-business-hours.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort("client disconnected")
	}
	return { signal: controller.signal, actor: null }
}

const sampleRows: readonly ClinicBusinessHourRecord[] = [
	{
		id: 1,
		dayOfWeek: 1,
		openTime: "09:00",
		closeTime: "18:00",
		isOpen: true,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	},
]

describe("GetClinicBusinessHoursService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns ordered rows from read repository", async () => {
				const readRepo: ClinicBusinessHoursReadRepository = {
					async listAll() {
						return ok(sampleRows)
					},
				}
				const service = new GetClinicBusinessHoursService(readRepo)

				const result = await service.execute(makeCtx(false))

				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}
				expect(result.value).toEqual(sampleRows)
			})

			test("returns empty array when table has no rows", async () => {
				const readRepo: ClinicBusinessHoursReadRepository = {
					async listAll() {
						return ok([])
					},
				}
				const service = new GetClinicBusinessHoursService(readRepo)

				const result = await service.execute(makeCtx(false))

				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}
				expect(result.value).toEqual([])
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before hitting repository when signal is already aborted", async () => {
				let called = false
				const readRepo: ClinicBusinessHoursReadRepository = {
					async listAll() {
						called = true
						return ok(sampleRows)
					},
				}
				const service = new GetClinicBusinessHoursService(readRepo)

				const result = await service.execute(makeCtx(true))

				expect(called).toBe(false)
				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(RequestAbortedError)
			})

			test("propagates UnexpectedError from repository", async () => {
				const readRepo: ClinicBusinessHoursReadRepository = {
					async listAll() {
						return err(new UnexpectedError("db failure", null))
					},
				}
				const service = new GetClinicBusinessHoursService(readRepo)

				const result = await service.execute(makeCtx(false))

				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(UnexpectedError)
			})
		})
	})
})
