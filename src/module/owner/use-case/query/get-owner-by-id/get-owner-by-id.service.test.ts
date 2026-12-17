import { describe, expect, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { TaxIdCipher } from "src/module/owner/domain/tax-id-cipher"
import type { IndividualOwnerProfileRecord, JuristicOwnerProfileRecord, OwnerProfileRecord, OwnerReadRepository } from "src/module/owner/use-case/query/owner-read.repo"
import { GetOwnerByIdService } from "./get-owner-by-id.service"

function makeIndividualRecord(overrides?: Partial<IndividualOwnerProfileRecord>): IndividualOwnerProfileRecord {
	return {
		id: 1,
		ownerCode: "OWN-202612-AB0001",
		type: "INDIVIDUAL",
		prefix: "MR",
		firstName: "เอกนิติ",
		lastName: "เลี้ยงหมา",
		taxId: "v1:enc:8627480061811",
		dateOfBirth: "1990-05-15",
		gender: "MALE",
		phoneNo: "0921874669",
		email: "qatest001@example.com",
		lineId: "a.line",
		acquisitionChannel: "WALK_IN",
		addresses: {
			residential: {
				id: 1,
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
		createdAt: "2025-11-20T12:10:25.000Z",
		updatedAt: "2025-11-20T12:10:25.000Z",
		...overrides,
	}
}

function makeJuristicRecord(overrides?: Partial<JuristicOwnerProfileRecord>): JuristicOwnerProfileRecord {
	return {
		id: 2,
		ownerCode: "OWN-20261120-0004",
		type: "JURISTIC",
		prefix: "COMMERCIAL",
		firstName: "บริษัท สยามเพ็ท จำกัด",
		lastName: null,
		taxId: "0215568005093",
		dateOfBirth: null,
		gender: null,
		phoneNo: "0870957124",
		email: "qatest004@example.com",
		lineId: "c.line",
		acquisitionChannel: "REFERRAL",
		addresses: {
			residential: {
				id: 4,
				isDefault: true,
				addressLine: "999/999 ซอยทดสอบ 99",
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
		createdAt: "2025-11-20T12:10:25.000Z",
		updatedAt: "2025-11-20T12:10:25.000Z",
		...overrides,
	}
}

function createFakeDeps(options: {
	readonly findResult?: Result<OwnerProfileRecord | null, RequestAbortedError | UnexpectedError>
	readonly decryptResult?: Result<string, UnexpectedError>
}) {
	const state = {
		findCalls: 0,
		lastOwnerId: null as number | null,
		seenCtx: [] as RequestContext[],
		decryptCalls: 0,
		lastEncryptedTaxId: null as string | null,
	}

	const ownerReadRepo: OwnerReadRepository = {
		async findActiveById(ctx: RequestContext, ownerId: number) {
			state.findCalls += 1
			state.lastOwnerId = ownerId
			state.seenCtx.push(ctx)
			return options.findResult ?? ok(null)
		},
		async listActive() {
			return ok({ totalItems: 0, items: [] })
		},
	}

	const taxIdCipher: TaxIdCipher = {
		encrypt: () => ok("v1:unused"),
		decrypt(encryptedTaxId: string) {
			state.decryptCalls += 1
			state.lastEncryptedTaxId = encryptedTaxId
			return options.decryptResult ?? ok(encryptedTaxId.replace(/^v1:enc:/, ""))
		},
		hash: () => ok("0".repeat(64)),
	}

	return { service: new GetOwnerByIdService(ownerReadRepo, taxIdCipher), state: state }
}

describe("GetOwnerByIdService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("returns INDIVIDUAL profile with decrypted 13-digit taxId", async () => {
				const record = makeIndividualRecord()
				const { service, state } = createFakeDeps({ findResult: ok(record) })
				const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

				const result = await service.execute(ctx, { ownerId: 1 })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({
						...record,
						taxId: "8627480061811",
					})
				}
				expect(state.findCalls).toBe(1)
				expect(state.lastOwnerId).toBe(1)
				expect(state.seenCtx).toEqual([ctx])
				expect(state.decryptCalls).toBe(1)
				expect(state.lastEncryptedTaxId).toBe("v1:enc:8627480061811")
			})

			test("returns JURISTIC profile with plaintext taxId without calling decrypt", async () => {
				const record = makeJuristicRecord()
				const { service, state } = createFakeDeps({ findResult: ok(record) })
				const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

				const result = await service.execute(ctx, { ownerId: 2 })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual(record)
				}
				expect(state.findCalls).toBe(1)
				expect(state.decryptCalls).toBe(0)
			})

			test("returns incomplete INDIVIDUAL profile with null taxId without calling decrypt", async () => {
				const record = makeIndividualRecord({
					lastName: null,
					taxId: null,
					dateOfBirth: null,
					gender: null,
					addresses: { residential: null, billing: null },
					consents: { privacyPolicy: false, appointment: false },
				})
				const { service, state } = createFakeDeps({ findResult: ok(record) })
				const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

				const result = await service.execute(ctx, { ownerId: 1 })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual(record)
				}
				expect(state.findCalls).toBe(1)
				expect(state.decryptCalls).toBe(0)
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError when read repository returns null", async () => {
				const { service, state } = createFakeDeps({ findResult: ok(null) })

				const result = await service.execute({ signal: new AbortController().signal, actor: null }, { ownerId: 99 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(NotFoundError)
					expect(result.error.message).toBe("Owner not found.")
				}
				expect(state.decryptCalls).toBe(0)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before querying read repository when signal is already aborted", async () => {
				const controller = new AbortController()
				controller.abort("client closed")
				const { service, state } = createFakeDeps({ findResult: ok(makeJuristicRecord()) })

				const result = await service.execute({ signal: controller.signal, actor: null }, { ownerId: 2 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(state.findCalls).toBe(0)
				expect(state.decryptCalls).toBe(0)
			})

			test("propagates RequestAbortedError from read repository", async () => {
				const aborted = new RequestAbortedError("Request aborted", new Error("aborted"))
				const { service } = createFakeDeps({ findResult: err(aborted) })

				const result = await service.execute({ signal: new AbortController().signal, actor: null }, { ownerId: 1 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBe(aborted)
				}
			})

			test("propagates UnexpectedError from read repository", async () => {
				const dbErr = new UnexpectedError("db down", new Error("ECONNREFUSED"))
				const { service } = createFakeDeps({ findResult: err(dbErr) })

				const result = await service.execute({ signal: new AbortController().signal, actor: null }, { ownerId: 1 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBe(dbErr)
				}
			})

			test("returns UnexpectedError when TaxIdCipher.decrypt fails for INDIVIDUAL owner", async () => {
				const decryptErr = new UnexpectedError("Failed to decrypt tax_id", new Error("auth tag mismatch"))
				const { service } = createFakeDeps({
					findResult: ok(makeIndividualRecord()),
					decryptResult: err(decryptErr),
				})

				const result = await service.execute({ signal: new AbortController().signal, actor: null }, { ownerId: 1 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBe(decryptErr)
				}
			})
		})
	})
})
