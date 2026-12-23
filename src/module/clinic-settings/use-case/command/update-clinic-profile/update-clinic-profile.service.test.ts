import { describe, expect, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ClinicProfileColumnChanges, ClinicProfileDbSnapshot } from "src/module/clinic-settings/domain/clinic-profile.domain"
import type { ClinicProfileUnitOfWorkRepos } from "src/module/clinic-settings/domain/clinic-profile.repo"
import { type UpdateClinicProfileRequest, UpdateClinicProfileService } from "./update-clinic-profile.service"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

function makeSnapshot(overrides: Partial<ClinicProfileDbSnapshot>): ClinicProfileDbSnapshot {
	return {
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
		...overrides,
	}
}

function makeRequest(overrides: Partial<UpdateClinicProfileRequest>): UpdateClinicProfileRequest {
	return {
		id: 1,
		clinicName: "Siam Vet Clinic",
		licenseNo: "LIC-1",
		taxId: "0105560012345",
		isVatRegistered: true,
		vatRate: 7,
		phoneNo: "0812345678",
		lineOaId: "@siamvet",
		addressLine: "123 Rd",
		subdistrict: "Sub",
		district: "Dist",
		province: "Bangkok",
		postalCode: "10110",
		...overrides,
	}
}

function makeFakeUow(repos: ClinicProfileUnitOfWorkRepos): UnitOfWork<ClinicProfileUnitOfWorkRepos> {
	return {
		async run<T, E>(work: (r: ClinicProfileUnitOfWorkRepos) => Promise<Result<T, E>>) {
			return work(repos)
		},
	}
}

describe("UpdateClinicProfileService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("applies update when normalized fields differ from locked row", async () => {
				const applied: { id: number | null; changes: ClinicProfileColumnChanges | null } = { id: null, changes: null }
				const uow = makeFakeUow({
					clinicProfiles: {
						async findByIdForUpdate() {
							return ok(makeSnapshot({}))
						},
						async applyUpdate(_ctx, id, changes) {
							applied.id = id
							applied.changes = changes
							return ok(undefined)
						},
					},
				})
				const service = new UpdateClinicProfileService(uow)

				const result = await service.execute(makeCtx(new AbortController().signal), makeRequest({}))

				expect(result.isOk()).toBe(true)
				expect(applied.id).toBe(1)
				expect(applied.changes).toEqual({
					clinicName: "Siam Vet Clinic",
					licenseNo: "LIC-1",
					taxId: "0105560012345",
					isVatRegistered: true,
					phoneNo: "0812345678",
					lineOaId: "@siamvet",
					addressLine: "123 Rd",
					subdistrict: "Sub",
					district: "Dist",
					province: "Bangkok",
					postalCode: "10110",
				})
			})

			test("skips applyUpdate when update is a no-op", async () => {
				let applyCalled = false
				const uow = makeFakeUow({
					clinicProfiles: {
						async findByIdForUpdate() {
							return ok(makeSnapshot({}))
						},
						async applyUpdate() {
							applyCalled = true
							return ok(undefined)
						},
					},
				})
				const service = new UpdateClinicProfileService(uow)

				const result = await service.execute(
					makeCtx(new AbortController().signal),
					makeRequest({
						clinicName: "  Vet Clinic  ",
						licenseNo: "   ",
						taxId: "",
						isVatRegistered: false,
						vatRate: null,
						phoneNo: null,
						lineOaId: "",
						addressLine: null,
						subdistrict: null,
						district: null,
						province: null,
						postalCode: null,
					})
				)

				expect(result.isOk()).toBe(true)
				expect(applyCalled).toBe(false)
			})
		})

		describe("Unhappy cases", () => {
			test("returns DomainValidationError without starting transaction when input invalid", async () => {
				let uowCalled = false
				const uow: UnitOfWork<ClinicProfileUnitOfWorkRepos> = {
					async run() {
						uowCalled = true
						return ok(undefined as never)
					},
				}
				const service = new UpdateClinicProfileService(uow)

				const result = await service.execute(makeCtx(new AbortController().signal), makeRequest({ clinicName: "   " }))

				expect(uowCalled).toBe(false)
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("returns NotFoundError when locked row does not exist", async () => {
				let applyCalled = false
				const uow = makeFakeUow({
					clinicProfiles: {
						async findByIdForUpdate() {
							return ok(null)
						},
						async applyUpdate() {
							applyCalled = true
							return ok(undefined)
						},
					},
				})
				const service = new UpdateClinicProfileService(uow)

				const result = await service.execute(makeCtx(new AbortController().signal), makeRequest({ id: 99 }))

				expect(applyCalled).toBe(false)
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before validation or transaction when signal already aborted", async () => {
				let uowCalled = false
				const uow: UnitOfWork<ClinicProfileUnitOfWorkRepos> = {
					async run() {
						uowCalled = true
						return ok(undefined as never)
					},
				}
				const controller = new AbortController()
				controller.abort(new Error("aborted"))
				const service = new UpdateClinicProfileService(uow)

				const result = await service.execute(makeCtx(controller.signal), makeRequest({}))

				expect(uowCalled).toBe(false)
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("returns RequestAbortedError and skips applyUpdate when signal aborts after findByIdForUpdate", async () => {
				const controller = new AbortController()
				let applyCalled = false
				const uow = makeFakeUow({
					clinicProfiles: {
						async findByIdForUpdate() {
							controller.abort(new Error("aborted while waiting on lock"))
							return ok(makeSnapshot({}))
						},
						async applyUpdate() {
							applyCalled = true
							return ok(undefined)
						},
					},
				})
				const service = new UpdateClinicProfileService(uow)

				const result = await service.execute(makeCtx(controller.signal), makeRequest({}))

				expect(applyCalled).toBe(false)
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("propagates UnexpectedError from findByIdForUpdate and applyUpdate", async () => {
				const findError = new UnexpectedError("find failed", null)
				const uowFindFail = makeFakeUow({
					clinicProfiles: {
						async findByIdForUpdate() {
							return err(findError)
						},
						async applyUpdate() {
							return ok(undefined)
						},
					},
				})
				const findRes = await new UpdateClinicProfileService(uowFindFail).execute(makeCtx(new AbortController().signal), makeRequest({}))
				expect(findRes.isErr()).toBe(true)
				if (findRes.isErr()) {
					expect(findRes.error).toBe(findError)
				}

				const applyError = new UnexpectedError("apply failed", null)
				const uowApplyFail = makeFakeUow({
					clinicProfiles: {
						async findByIdForUpdate() {
							return ok(makeSnapshot({}))
						},
						async applyUpdate() {
							return err(applyError)
						},
					},
				})
				const applyRes = await new UpdateClinicProfileService(uowApplyFail).execute(makeCtx(new AbortController().signal), makeRequest({}))
				expect(applyRes.isErr()).toBe(true)
				if (applyRes.isErr()) {
					expect(applyRes.error).toBe(applyError)
				}
			})
		})
	})
})
