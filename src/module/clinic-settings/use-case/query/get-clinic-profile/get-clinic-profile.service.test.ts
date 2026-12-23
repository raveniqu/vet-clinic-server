import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicProfileReadRepository, ClinicProfileRecord } from "../clinic-profile-read.repo"
import { GetClinicProfileService } from "./get-clinic-profile.service"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

const sampleRecord: ClinicProfileRecord = {
	id: 1,
	clinicName: "Vet Clinic",
	licenseNo: null,
	taxId: null,
	isVatRegistered: false,
	vatRate: 7,
	phoneNo: null,
	lineOaId: null,
	addressLine: null,
	subdistrict: null,
	district: null,
	province: null,
	postalCode: null,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-02T00:00:00.000Z",
}

describe("GetClinicProfileService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns clinic profile record when repository finds singleton row", async () => {
				const repo: ClinicProfileReadRepository = {
					async getSingleton() {
						return ok(sampleRecord)
					},
				}
				const service = new GetClinicProfileService(repo)

				const result = await service.execute(makeCtx(new AbortController().signal))

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual(sampleRecord)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when clinic_profile has no row", async () => {
				const repo: ClinicProfileReadRepository = {
					async getSingleton() {
						return ok(null)
					},
				}
				const service = new GetClinicProfileService(repo)

				const result = await service.execute(makeCtx(new AbortController().signal))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before calling repo when signal already aborted", async () => {
				let called = false
				const repo: ClinicProfileReadRepository = {
					async getSingleton() {
						called = true
						return ok(sampleRecord)
					},
				}
				const controller = new AbortController()
				controller.abort(new Error("client gone"))
				const service = new GetClinicProfileService(repo)

				const result = await service.execute(makeCtx(controller.signal))

				expect(called).toBe(false)
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("propagates RequestAbortedError and UnexpectedError from repository", async () => {
				for (const repoError of [new RequestAbortedError("aborted", null), new UnexpectedError("db down", null)]) {
					const repo: ClinicProfileReadRepository = {
						async getSingleton() {
							return err(repoError)
						},
					}
					const service = new GetClinicProfileService(repo)

					const result = await service.execute(makeCtx(new AbortController().signal))

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBe(repoError)
					}
				}
			})
		})
	})
})
