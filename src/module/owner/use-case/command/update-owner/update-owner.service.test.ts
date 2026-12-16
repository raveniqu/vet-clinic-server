import { describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { type LogRecord, configure, reset } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { OwnerDbSnapshot, OwnerUpdatePlan } from "src/module/owner/domain/owner.domain"
import type { OwnerRepository, OwnerUnitOfWorkRepos, RunningNumberSequenceRepository } from "src/module/owner/domain/owner.repo"
import type { TaxIdCipher } from "src/module/owner/domain/tax-id-cipher"
import { type UpdateOwnerRequest, UpdateOwnerService } from "./update-owner.service"

function makeIndividualSnapshot(): OwnerDbSnapshot {
	return {
		id: 42,
		type: "INDIVIDUAL",
		prefix: "MR",
		firstName: "เอกนิติ",
		lastName: "เลี้ยงหมา",
		taxId: "enc:8627480061811",
		taxIdHash: "hash:8627480061811".padEnd(64, "0"),
		dateOfBirth: "1990-05-15",
		gender: "MALE",
		phoneNo: "0921874669",
		email: "qatest001@example.com",
		lineId: "a.line",
		acquisitionChannel: "WALK_IN",
		addresses: {
			residential: {
				id: 10,
				type: "RESIDENTIAL",
				isDefault: true,
				addressLine: "88/12 ซอยสุขุมวิท 55",
				subdistrict: "คลองตันเหนือ",
				district: "วัฒนา",
				province: "กรุงเทพมหานคร",
				postalCode: "10110",
			},
			billing: null,
		},
		consents: {
			privacyPolicy: true,
			appointment: false,
		},
	}
}

function makeUpdateRequest(overrides?: Partial<UpdateOwnerRequest>): UpdateOwnerRequest {
	return {
		ownerId: 42,
		type: "INDIVIDUAL",
		prefix: "MR",
		firstName: "เอกนิติ",
		lastName: "เลี้ยงหมา",
		taxId: "8627480061811",
		dateOfBirth: "1990-05-15",
		gender: "MALE",
		phoneNo: "0921874669",
		email: "QATest001@Example.COM",
		lineId: "a.line",
		acquisitionChannel: "WALK_IN",
		addresses: {
			residential: {
				isDefault: true,
				addressLine: "88/12 ซอยสุขุมวิท 55",
				subdistrict: "คลองตันเหนือ",
				district: "วัฒนา",
				province: "กรุงเทพมหานคร",
				postalCode: "10110",
			},
			billing: null,
		},
		consents: {
			privacyPolicy: true,
			appointment: false,
		},
		...overrides,
	} as UpdateOwnerRequest
}

function createFakeDeps(options?: {
	readonly findActiveForUpdateResult?: Result<OwnerDbSnapshot | null, UnexpectedError>
	readonly applyUpdateResult?: Result<void, ConflictError | UnexpectedError>
	readonly hashResult?: Result<string, UnexpectedError>
}) {
	const state = {
		uowRuns: 0,
		committed: 0,
		rolledBack: 0,
		applyUpdateCalls: 0,
		appliedPlan: null as OwnerUpdatePlan | null,
		seenCtx: [] as RequestContext[],
	}

	const sequences: RunningNumberSequenceRepository = {
		async nextNumber() {
			return ok(1)
		},
	}

	const owners: OwnerRepository = {
		async create() {
			return ok(1)
		},
		async softDeleteActive() {
			return ok(true)
		},
		async findActiveForUpdate(ctx: RequestContext) {
			state.seenCtx.push(ctx)
			return options?.findActiveForUpdateResult ?? ok(makeIndividualSnapshot())
		},
		async applyUpdate(ctx: RequestContext, _ownerId: number, plan: OwnerUpdatePlan) {
			state.seenCtx.push(ctx)
			state.applyUpdateCalls += 1
			state.appliedPlan = plan
			return options?.applyUpdateResult ?? ok(undefined)
		},
	}

	const uow: UnitOfWork<OwnerUnitOfWorkRepos> = {
		async run<T, E>(work: (repos: OwnerUnitOfWorkRepos) => Promise<Result<T, E>>) {
			state.uowRuns += 1
			const result = await work({ owners: owners, sequences: sequences })
			if (result.isErr()) {
				state.rolledBack += 1
			} else {
				state.committed += 1
			}
			return result
		},
	}

	const clock: Clock = {
		now: () => new Date("2026-11-28T10:00:00.000Z"),
	}

	const cipher: TaxIdCipher = {
		encrypt(plainTaxId: string) {
			return ok(`enc:${plainTaxId}`)
		},
		decrypt(encryptedTaxId: string) {
			return ok(encryptedTaxId.replace(/^enc:/, ""))
		},
		hash(plainTaxId: string) {
			return options?.hashResult ?? ok(`hash:${plainTaxId}`.padEnd(64, "0"))
		},
	}

	return {
		service: new UpdateOwnerService(uow, clock, cipher),
		state: state,
	}
}

async function withCapturedOwnerLogs(fn: (records: LogRecord[]) => Promise<void>): Promise<void> {
	const records: LogRecord[] = []
	await reset()
	await configure({
		contextLocalStorage: new AsyncLocalStorage<Record<string, unknown>>(),
		sinks: {
			test: (record) => {
				records.push(record)
			},
		},
		loggers: [{ category: ["app", "owner"], lowestLevel: "info", sinks: ["test"] }],
	})
	try {
		await fn(records)
	} finally {
		await reset()
	}
}

describe("UpdateOwnerService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("persists diff plan inside UoW and emits PII-free info log when changes exist", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const { service, state } = createFakeDeps()
					const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

					const result = await service.execute(ctx, makeUpdateRequest({ firstName: "ชื่อใหม่" }))

					expect(result.isOk()).toBe(true)
					expect(state.uowRuns).toBe(1)
					expect(state.committed).toBe(1)
					expect(state.applyUpdateCalls).toBe(1)
					expect(state.appliedPlan?.ownerColumns.firstName).toBe("ชื่อใหม่")
					expect(state.seenCtx).toEqual([ctx, ctx])

					expect(records).toHaveLength(1)
					expect(records[0]?.level).toBe("info")
					expect(records[0]?.rawMessage).toBe("Owner {ownerId} updated")
					expect(records[0]?.properties).toEqual({ ownerId: 42 })
				})
			})

			test("skips applyUpdate and emits no info log on total no-op submission", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const { service, state } = createFakeDeps()
					const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

					const result = await service.execute(ctx, makeUpdateRequest())

					expect(result.isOk()).toBe(true)
					expect(state.uowRuns).toBe(1)
					expect(state.committed).toBe(1)
					expect(state.applyUpdateCalls).toBe(0)
					expect(records).toHaveLength(0)
				})
			})

			test("completes an emergency INDIVIDUAL owner snapshot (null taxId/address/consents) and appends both consent rows", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const emergencySnapshot = {
						...makeIndividualSnapshot(),
						lastName: null,
						taxId: null,
						taxIdHash: null,
						dateOfBirth: null,
						gender: null,
						addresses: { residential: null, billing: null },
						consents: { privacyPolicy: null, appointment: null },
					}
					const { service, state } = createFakeDeps({ findActiveForUpdateResult: ok(emergencySnapshot) })
					const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

					const result = await service.execute(ctx, makeUpdateRequest())

					expect(result.isOk()).toBe(true)
					expect(state.uowRuns).toBe(1)
					expect(state.committed).toBe(1)
					expect(state.applyUpdateCalls).toBe(1)
					expect(state.appliedPlan?.ownerColumns.taxId).toBe("enc:8627480061811")
					expect(state.appliedPlan?.addresses.residential.kind).toBe("insert")
					expect(state.appliedPlan?.consentsToAppend).toEqual([
						{ type: "PRIVACY_POLICY", isGranted: true },
						{ type: "APPOINTMENT", isGranted: false },
					])
					expect(records).toHaveLength(1)
				})
			})
		})

		describe("Unhappy cases", () => {
			test("fails fast with DomainValidationError before opening UoW on invalid payload", async () => {
				const { service, state } = createFakeDeps()
				const result = await service.execute({ signal: new AbortController().signal, actor: null }, makeUpdateRequest({ dateOfBirth: "2026-11-29" }))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
				expect(state.uowRuns).toBe(0)
			})

			test("fails fast with DomainValidationError before opening UoW when privacyPolicy is false", async () => {
				const { service, state } = createFakeDeps()
				const result = await service.execute(
					{ signal: new AbortController().signal, actor: null },
					makeUpdateRequest({ consents: { privacyPolicy: false, appointment: true } })
				)

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
				expect(state.uowRuns).toBe(0)
			})

			test("returns NotFoundError and rolls back when active owner does not exist", async () => {
				const { service, state } = createFakeDeps({ findActiveForUpdateResult: ok(null) })
				const result = await service.execute({ signal: new AbortController().signal, actor: null }, makeUpdateRequest())

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
					expect(result.error.message).toBe("Owner not found.")
				}
				expect(state.uowRuns).toBe(1)
				expect(state.rolledBack).toBe(1)
				expect(state.applyUpdateCalls).toBe(0)
			})

			test("returns DomainValidationError and rolls back on immutable owner type mismatch", async () => {
				const { service, state } = createFakeDeps()
				const result = await service.execute(
					{ signal: new AbortController().signal, actor: null },
					makeUpdateRequest({
						type: "JURISTIC",
						prefix: "COMMERCIAL",
						taxId: "0215568005093",
					} as Partial<UpdateOwnerRequest>)
				)

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Owner type cannot be changed.")
				}
				expect(state.uowRuns).toBe(1)
				expect(state.rolledBack).toBe(1)
				expect(state.applyUpdateCalls).toBe(0)
			})

			test("propagates ConflictError and rolls back without emitting info log", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const conflictErr = new ConflictError("An active owner with this phone_no already exists.", "uniq_owners_phone_no_live")
					const { service, state } = createFakeDeps({ applyUpdateResult: err(conflictErr) })

					const result = await service.execute({ signal: new AbortController().signal, actor: null }, makeUpdateRequest({ phoneNo: "0899999999" }))

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBe(conflictErr)
					}
					expect(state.rolledBack).toBe(1)
					expect(records).toHaveLength(0)
				})
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW when RequestContext.signal is aborted", async () => {
				const controller = new AbortController()
				controller.abort("client disconnected")
				const { service, state } = createFakeDeps()

				const result = await service.execute({ signal: controller.signal, actor: null }, makeUpdateRequest())

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(state.uowRuns).toBe(0)
			})

			test("rolls back and propagates UnexpectedError when cipher or repository fails", async () => {
				const cipherErr = new UnexpectedError("hash boom", new Error("crypto"))
				const { service, state } = createFakeDeps({ hashResult: err(cipherErr) })

				const result = await service.execute({ signal: new AbortController().signal, actor: null }, makeUpdateRequest())

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBe(cipherErr)
				}
				expect(state.uowRuns).toBe(1)
				expect(state.rolledBack).toBe(1)
			})
		})
	})
})
