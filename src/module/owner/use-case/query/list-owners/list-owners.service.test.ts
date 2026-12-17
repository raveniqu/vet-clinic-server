import { describe, expect, test } from "bun:test"
import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { TaxIdCipher } from "src/module/owner/domain/tax-id-cipher"
import type {
	IndividualOwnerListItemRecord,
	JuristicOwnerListItemRecord,
	OwnerListFilter,
	OwnerListPageRecord,
	OwnerReadRepository,
} from "src/module/owner/use-case/query/owner-read.repo"
import { type ListOwnersRequest, ListOwnersService } from "./list-owners.service"

function makeRequest(overrides?: Partial<ListOwnersRequest>): ListOwnersRequest {
	return {
		page: 1,
		limit: 20,
		search: null,
		type: null,
		acquisitionChannel: null,
		createdFrom: null,
		createdTo: null,
		sort: "created_at:desc",
		...overrides,
	}
}

function makeIndividualItem(overrides?: Partial<IndividualOwnerListItemRecord>): IndividualOwnerListItemRecord {
	return {
		id: 1,
		ownerCode: "OWN-202612-AB0001",
		type: "INDIVIDUAL",
		prefix: "MR",
		firstName: "เอกนิติ",
		lastName: "เลี้ยงหมา",
		phoneNo: "0921874669",
		lineId: "a.line",
		email: "qatest001@example.com",
		taxId: "v1:enc:1061234567296",
		acquisitionChannel: "WALK_IN",
		createdAt: "2025-11-20T12:10:25.000Z",
		address: {
			id: 1,
			addressLine: "88/12 ซอยสุขุมวิท 55",
			subdistrict: "คลองตันเหนือ",
			district: "วัฒนา",
			province: "กรุงเทพมหานคร",
			postalCode: "10110",
		},
		consents: {
			privacyPolicy: true,
			appointment: false,
		},
		petCount: 2,
		...overrides,
	}
}

function makeJuristicItem(overrides?: Partial<JuristicOwnerListItemRecord>): JuristicOwnerListItemRecord {
	return {
		id: 2,
		ownerCode: "OWN-20261120-0002",
		type: "JURISTIC",
		prefix: "COMMERCIAL",
		firstName: "บริษัท สยามเพ็ท จำกัด",
		lastName: null,
		phoneNo: "0870957124",
		lineId: "c.line",
		email: "qatest004@example.com",
		taxId: "0105542073726",
		acquisitionChannel: "REFERRAL",
		createdAt: "2025-11-20T12:10:25.000Z",
		address: null,
		consents: {
			privacyPolicy: true,
			appointment: false,
		},
		petCount: 0,
		...overrides,
	}
}

function createFakeDeps(options: {
	readonly listResult?: Result<OwnerListPageRecord, RequestAbortedError | UnexpectedError>
	readonly decryptResult?: Result<string, UnexpectedError>
	readonly hashResult?: Result<string, UnexpectedError>
}) {
	const state = {
		listCalls: 0,
		lastFilter: null as OwnerListFilter | null,
		seenCtx: [] as RequestContext[],
		decryptCalls: 0,
		hashCalls: 0,
		lastHashed: null as string | null,
	}

	const ownerReadRepo: OwnerReadRepository = {
		async findActiveById() {
			return ok(null)
		},
		async listActive(ctx: RequestContext, filter: OwnerListFilter) {
			state.listCalls += 1
			state.lastFilter = filter
			state.seenCtx.push(ctx)
			return options.listResult ?? ok({ totalItems: 0, items: [] })
		},
	}

	const taxIdCipher: TaxIdCipher = {
		encrypt: () => ok("v1:unused"),
		decrypt(encryptedTaxId: string) {
			state.decryptCalls += 1
			return options.decryptResult ?? ok(encryptedTaxId.replace(/^v1:enc:/, ""))
		},
		hash(plainTaxId: string) {
			state.hashCalls += 1
			state.lastHashed = plainTaxId
			return options.hashResult ?? ok("ab".repeat(32))
		},
	}

	return { service: new ListOwnersService(ownerReadRepo, taxIdCipher), state: state }
}

describe("ListOwnersService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("decrypts and masks INDIVIDUAL taxId while keeping JURISTIC taxId plaintext", async () => {
				const individual = makeIndividualItem()
				const juristic = makeJuristicItem()
				const { service, state } = createFakeDeps({
					listResult: ok({ totalItems: 2, items: [individual, juristic] }),
				})
				const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

				const result = await service.execute(ctx, makeRequest())

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.items).toEqual([{ ...individual, taxId: "106XXXXXX7296" }, juristic])
					expect(result.value.totalItems).toBe(2)
					expect(result.value.totalPages).toBe(1)
					expect(result.value.hasNext).toBe(false)
					expect(result.value.hasPrev).toBe(false)
				}
				expect(state.decryptCalls).toBe(1)
				expect(state.hashCalls).toBe(0)
				expect(state.seenCtx).toEqual([ctx])
			})

			test("skips decrypt and masking for incomplete INDIVIDUAL owner with null taxId", async () => {
				const incomplete = makeIndividualItem({
					lastName: null,
					taxId: null,
					address: null,
					consents: { privacyPolicy: false, appointment: false },
				})
				const { service, state } = createFakeDeps({
					listResult: ok({ totalItems: 1, items: [incomplete] }),
				})

				const result = await service.execute({ signal: new AbortController().signal, actor: null }, makeRequest())

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.items).toEqual([incomplete])
				}
				expect(state.decryptCalls).toBe(0)
			})

			test("computes HMAC hash when search is an exact 13-digit string and skips hash otherwise", async () => {
				const { service, state } = createFakeDeps({ listResult: ok({ totalItems: 0, items: [] }) })

				await service.execute({ signal: new AbortController().signal, actor: null }, makeRequest({ search: "1061234567296" }))

				expect(state.hashCalls).toBe(1)
				expect(state.lastHashed).toBe("1061234567296")
				expect(state.lastFilter?.taxIdSearch).toEqual({
					plain: "1061234567296",
					hash: "ab".repeat(32),
				})

				await service.execute({ signal: new AbortController().signal, actor: null }, makeRequest({ search: "OWN-2026" }))
				expect(state.hashCalls).toBe(1)
				expect(state.lastFilter?.taxIdSearch).toBeNull()
			})

			test("computes pagination flags accurately including totalItems=0 and page > totalPages (hasPrev=false)", async () => {
				const { service: emptyService } = createFakeDeps({ listResult: ok({ totalItems: 0, items: [] }) })
				const emptyRes = await emptyService.execute({ signal: new AbortController().signal, actor: null }, makeRequest({ page: 1, limit: 20 }))
				expect(emptyRes._unsafeUnwrap()).toMatchObject({
					totalItems: 0,
					totalPages: 0,
					hasNext: false,
					hasPrev: false,
				})

				const { service: middleService } = createFakeDeps({ listResult: ok({ totalItems: 25, items: [makeJuristicItem()] }) })
				const middleRes = await middleService.execute({ signal: new AbortController().signal, actor: null }, makeRequest({ page: 2, limit: 10 }))
				expect(middleRes._unsafeUnwrap()).toMatchObject({
					totalItems: 25,
					totalPages: 3,
					hasNext: true,
					hasPrev: true,
				})

				const { service: beyondService } = createFakeDeps({ listResult: ok({ totalItems: 25, items: [] }) })
				const beyondRes = await beyondService.execute({ signal: new AbortController().signal, actor: null }, makeRequest({ page: 4, limit: 10 }))
				expect(beyondRes._unsafeUnwrap()).toMatchObject({
					totalItems: 25,
					totalPages: 3,
					hasNext: false,
					hasPrev: false,
				})
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before hashing or querying when signal is already aborted", async () => {
				const controller = new AbortController()
				controller.abort("client closed")
				const { service, state } = createFakeDeps({})

				const result = await service.execute({ signal: controller.signal, actor: null }, makeRequest({ search: "1061234567296" }))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(state.hashCalls).toBe(0)
				expect(state.listCalls).toBe(0)
			})

			test("returns UnexpectedError when TaxIdCipher.hash fails on 13-digit search", async () => {
				const hashErr = new UnexpectedError("hmac failed", new Error("key error"))
				const { service, state } = createFakeDeps({ hashResult: err(hashErr) })

				const result = await service.execute({ signal: new AbortController().signal, actor: null }, makeRequest({ search: "1061234567296" }))

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBe(hashErr)
				}
				expect(state.listCalls).toBe(0)
			})

			test("propagates RequestAbortedError and UnexpectedError from read repository", async () => {
				const aborted = new RequestAbortedError("Request aborted", new Error("aborted"))
				const { service: abortSvc } = createFakeDeps({ listResult: err(aborted) })
				expect((await abortSvc.execute({ signal: new AbortController().signal, actor: null }, makeRequest()))._unsafeUnwrapErr()).toBe(aborted)

				const dbErr = new UnexpectedError("db down", new Error("ECONNREFUSED"))
				const { service: errSvc } = createFakeDeps({ listResult: err(dbErr) })
				expect((await errSvc.execute({ signal: new AbortController().signal, actor: null }, makeRequest()))._unsafeUnwrapErr()).toBe(dbErr)
			})

			test("returns UnexpectedError when decryption fails or decrypted INDIVIDUAL taxId is not 13 digits", async () => {
				const decryptErr = new UnexpectedError("Failed to decrypt tax_id", new Error("bad tag"))
				const { service: failSvc } = createFakeDeps({
					listResult: ok({ totalItems: 1, items: [makeIndividualItem()] }),
					decryptResult: err(decryptErr),
				})
				const failRes = await failSvc.execute({ signal: new AbortController().signal, actor: null }, makeRequest())
				expect(failRes.isErr()).toBe(true)
				if (failRes.isErr()) {
					expect(failRes.error).toBe(decryptErr)
				}

				const { service: badFormatSvc } = createFakeDeps({
					listResult: ok({ totalItems: 1, items: [makeIndividualItem()] }),
					decryptResult: ok("12345-CORRUPT"),
				})
				const badFormatRes = await badFormatSvc.execute({ signal: new AbortController().signal, actor: null }, makeRequest())
				expect(badFormatRes.isErr()).toBe(true)
				if (badFormatRes.isErr()) {
					expect(badFormatRes.error).toBeInstanceOf(UnexpectedError)
					expect(badFormatRes.error.message).not.toContain("12345-CORRUPT")
				}
			})
		})
	})
})
