import { describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { type LogRecord, configure, reset } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { createApp } from "src/app"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import type { ListOwnersResponse } from "./contracts"
import type { OwnerUnitOfWorkRepos } from "./domain/owner.repo"
import type { TaxIdCipher } from "./domain/tax-id-cipher"
import { createOwnerRoutes } from "./routes"
import { type DeleteOwnerRequest, DeleteOwnerService, type DeleteOwnerUseCase } from "./use-case/command/delete-owner/delete-owner.service"
import { type RegisterOwnerRequest, type RegisterOwnerResult, RegisterOwnerService, type RegisterOwnerUseCase } from "./use-case/command/register-owner/register-owner.service"
import { type UpdateOwnerRequest, UpdateOwnerService, type UpdateOwnerUseCase } from "./use-case/command/update-owner/update-owner.service"
import { type GetOwnerByIdRequest, type GetOwnerByIdResult, GetOwnerByIdService, type GetOwnerByIdUseCase } from "./use-case/query/get-owner-by-id/get-owner-by-id.service"
import { type ListOwnersRequest, type ListOwnersResult, ListOwnersService, type ListOwnersUseCase } from "./use-case/query/list-owners/list-owners.service"
import type { OwnerReadRepository } from "./use-case/query/owner-read.repo"

function makeValidJuristicPayload() {
	return {
		type: "JURISTIC",
		prefix: "COMMERCIAL",
		first_name: "บริษัท สยามเพ็ท จำกัด",
		tax_id: "0215568005093",
		phone_no: "0870957124",
		email: "QATest004@Example.COM",
		line_id: "c.line",
		acquisition_channel: "REFERRAL",
		addresses: {
			residential: {
				is_default: true,
				address_line: "999/999 ซอยทดสอบ 99",
				subdistrict: "คลองตันเหนือ",
				district: "วัฒนา",
				province: "กรุงเทพมหานคร",
				postal_code: "10110",
			},
			billing: null,
		},
		consents: {
			privacy_policy: true,
			appointment: false,
		},
	}
}

function makeValidIndividualPayload() {
	return {
		type: "INDIVIDUAL",
		prefix: "MR",
		first_name: "เอกนิติ",
		last_name: "เลี้ยงหมา",
		tax_id: "8627480061811",
		date_of_birth: "1990-05-15",
		gender: "MALE",
		phone_no: "0921874669",
		email: "QATest001@Example.COM",
		line_id: "a.line",
		acquisition_channel: "WALK_IN",
		addresses: {
			residential: {
				is_default: true,
				address_line: "88/12 ซอยสุขุมวิท 55",
				subdistrict: "คลองตันเหนือ",
				district: "วัฒนา",
				province: "กรุงเทพมหานคร",
				postal_code: "10110",
			},
			billing: null,
		},
		consents: {
			privacy_policy: true,
			appointment: false,
		},
	}
}

const unusedGetOwnerService: GetOwnerByIdUseCase = {
	async execute() {
		return err(new NotFoundError("Owner not found."))
	},
}

const unusedRegisterOwnerService: RegisterOwnerUseCase = {
	async execute() {
		return ok({ id: 1 })
	},
}

const unusedDeleteOwnerService: DeleteOwnerUseCase = {
	async execute() {
		return ok(undefined)
	},
}

const unusedUpdateOwnerService: UpdateOwnerUseCase = {
	async execute() {
		return ok(undefined)
	},
}

const unusedListOwnersService: ListOwnersUseCase = {
	async execute() {
		return ok({
			page: 1,
			limit: 20,
			totalItems: 0,
			totalPages: 0,
			hasNext: false,
			hasPrev: false,
			items: [],
		})
	},
}

function createFakeApp(service: RegisterOwnerUseCase) {
	return createApp({
		nodeEnv: "development",
		corsOrigins: [],
		ownerRoutes: createOwnerRoutes({
			registerOwnerService: service,
			updateOwnerService: unusedUpdateOwnerService,
			deleteOwnerService: unusedDeleteOwnerService,
			getOwnerByIdService: unusedGetOwnerService,
			listOwnersService: unusedListOwnersService,
		}),
	})
}

function createUpdateOwnerFakeApp(service: UpdateOwnerUseCase) {
	return createApp({
		nodeEnv: "development",
		corsOrigins: [],
		ownerRoutes: createOwnerRoutes({
			registerOwnerService: unusedRegisterOwnerService,
			updateOwnerService: service,
			deleteOwnerService: unusedDeleteOwnerService,
			getOwnerByIdService: unusedGetOwnerService,
			listOwnersService: unusedListOwnersService,
		}),
	})
}

function createDeleteOwnerFakeApp(service: DeleteOwnerUseCase) {
	return createApp({
		nodeEnv: "development",
		corsOrigins: [],
		ownerRoutes: createOwnerRoutes({
			registerOwnerService: unusedRegisterOwnerService,
			updateOwnerService: unusedUpdateOwnerService,
			deleteOwnerService: service,
			getOwnerByIdService: unusedGetOwnerService,
			listOwnersService: unusedListOwnersService,
		}),
	})
}

function createGetOwnerFakeApp(service: GetOwnerByIdUseCase) {
	return createApp({
		nodeEnv: "development",
		corsOrigins: [],
		ownerRoutes: createOwnerRoutes({
			registerOwnerService: unusedRegisterOwnerService,
			updateOwnerService: unusedUpdateOwnerService,
			deleteOwnerService: unusedDeleteOwnerService,
			getOwnerByIdService: service,
			listOwnersService: unusedListOwnersService,
		}),
	})
}

function createListOwnersFakeApp(service: ListOwnersUseCase) {
	return createApp({
		nodeEnv: "development",
		corsOrigins: [],
		ownerRoutes: createOwnerRoutes({
			registerOwnerService: unusedRegisterOwnerService,
			updateOwnerService: unusedUpdateOwnerService,
			deleteOwnerService: unusedDeleteOwnerService,
			getOwnerByIdService: unusedGetOwnerService,
			listOwnersService: service,
		}),
	})
}

function createInMemoryServiceApp() {
	let uowRuns = 0
	const uow: UnitOfWork<OwnerUnitOfWorkRepos> = {
		async run<T, E>(work: (repos: OwnerUnitOfWorkRepos) => Promise<Result<T, E>>) {
			uowRuns += 1
			return work({
				sequences: { nextNumber: async () => ok(1) },
				owners: {
					create: async () => ok(42),
					softDeleteActive: async () => ok(false),
					findActiveForUpdate: async () => ok(null),
					applyUpdate: async () => ok(undefined),
				},
			})
		},
	}
	const fakeCipher: TaxIdCipher = {
		encrypt: (plainTaxId: string) => ok(`v1:enc:${plainTaxId}`),
		decrypt: (encryptedTaxId: string) => ok(encryptedTaxId.replace(/^v1:enc:/, "")),
		hash: (plainTaxId: string) => ok(`hash:${plainTaxId}`.padEnd(64, "0")),
	}
	const service = new RegisterOwnerService(uow, { now: () => new Date("2026-11-28T10:00:00.000Z") }, fakeCipher, { nextTwoLetters: () => "AB" })
	return { app: createFakeApp(service), getUowRuns: () => uowRuns }
}

function listOwners(app: ReturnType<typeof createApp>, queryString: string, signal?: AbortSignal) {
	const suffix = queryString.length > 0 ? `?${queryString}` : ""
	return app.handle(
		new Request(`http://localhost/api/v1/owners${suffix}`, {
			method: "GET",
			signal: signal,
		})
	)
}

function getOwner(app: ReturnType<typeof createApp>, rawId: string, signal?: AbortSignal) {
	return app.handle(
		new Request(`http://localhost/api/v1/owners/${rawId}`, {
			method: "GET",
			signal: signal,
		})
	)
}

function deleteOwner(app: ReturnType<typeof createApp>, rawId: string, signal?: AbortSignal) {
	return app.handle(
		new Request(`http://localhost/api/v1/owners/${rawId}`, {
			method: "DELETE",
			signal: signal,
		})
	)
}

function postOwners(app: ReturnType<typeof createApp>, body: unknown, signal?: AbortSignal) {
	return app.handle(
		new Request("http://localhost/api/v1/owners", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: typeof body === "string" ? body : JSON.stringify(body),
			signal: signal,
		})
	)
}

describe("POST /api/v1/owners", () => {
	describe("Happy cases", () => {
		test("returns 201 Created with { id }, Location header, and security headers for valid JURISTIC payload", async () => {
			let capturedRequest: RegisterOwnerRequest | null = null
			const app = createFakeApp({
				async execute(_ctx: RequestContext, req: RegisterOwnerRequest): Promise<Result<RegisterOwnerResult, never>> {
					capturedRequest = req
					return ok({ id: 42 })
				},
			})

			const response = await postOwners(app, makeValidJuristicPayload())

			expect(response.status).toBe(201)
			expect(response.headers.get("location")).toBe("/api/v1/owners/42")
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(await response.json()).toEqual({ id: 42 })
			expect(capturedRequest).not.toBeNull()
		})

		test("returns 201 Created with { id }, Location header, and security headers for valid INDIVIDUAL payload", async () => {
			const { app } = createInMemoryServiceApp()

			const response = await postOwners(app, makeValidIndividualPayload())

			expect(response.status).toBe(201)
			expect(response.headers.get("location")).toBe("/api/v1/owners/42")
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(await response.json()).toEqual({ id: 42 })
		})

		test("returns 201 Created for both INDIVIDUAL and JURISTIC with appointment true and false", async () => {
			const { app } = createInMemoryServiceApp()

			for (const base of [makeValidIndividualPayload(), makeValidJuristicPayload()]) {
				for (const appointment of [true, false]) {
					const response = await postOwners(app, {
						...base,
						consents: { privacy_policy: true, appointment: appointment },
					})
					expect(response.status).toBe(201)
					expect(await response.json()).toEqual({ id: 42 })
				}
			}
		})

		test("accepts billing address with is_default: true and omitted/null optional fields", async () => {
			const { app } = createInMemoryServiceApp()
			const payload = makeValidJuristicPayload()
			const withBilling = {
				...payload,
				email: undefined,
				line_id: null,
				addresses: {
					residential: {
						address_line: "1/1 Res",
						subdistrict: "Sub1",
						district: "Dist1",
						province: "Prov1",
						postal_code: "10110",
					},
					billing: {
						is_default: true,
						address_line: "2/2 Bill",
						subdistrict: "Sub2",
						district: "Dist2",
						province: "Prov2",
						postal_code: "10200",
					},
				},
			}

			const response = await postOwners(app, withBilling)

			expect(response.status).toBe(201)
			expect(response.headers.get("location")).toBe("/api/v1/owners/42")
			expect(await response.json()).toEqual({ id: 42 })
		})
	})

	describe("Unhappy cases", () => {
		test("returns 400 Bad Request on malformed JSON", async () => {
			const { app } = createInMemoryServiceApp()

			const response = await postOwners(app, "{not valid json")

			expect(response.status).toBe(400)
			const body = (await response.json()) as ErrorResponseBody
			expect(typeof body.error_message).toBe("string")
		})

		test("returns 400 Bad Request on unknown fields or disallowed personal fields (last_name, date_of_birth, gender) on JURISTIC", async () => {
			const { app } = createInMemoryServiceApp()
			const base = makeValidJuristicPayload()

			for (const badPayload of [
				{ ...base, unknown_field: "nope" },
				{ ...base, last_name: "Smith" },
				{ ...base, date_of_birth: "1990-05-15" },
				{ ...base, gender: "MALE" },
				{ ...base, addresses: { ...base.addresses, extra: true } },
				{ ...base, addresses: { ...base.addresses, residential: { ...base.addresses.residential, extra: true } } },
				{ ...base, consents: { ...base.consents, extra: true } },
				{ ...base, consents: { ...base.consents, marketing: true } },
				{ ...base, consents: { ...base.consents, media: false } },
				{ ...base, consents: { ...base.consents, research: false } },
				{ ...base, consents: { appointment: true } },
				{ ...base, consents: { privacy_policy: true } },
				{ ...base, consents: { privacy_policy: "true", appointment: true } },
				{ ...base, consents: { privacy_policy: true, appointment: 1 } },
				{ ...base, consents: { privacy_policy: true, appointment: null } },
			]) {
				const response = await postOwners(app, badPayload)
				expect(response.status).toBe(400)
				const body = (await response.json()) as ErrorResponseBody
				expect(typeof body.error_message).toBe("string")
			}
		})

		test("returns 400 Bad Request on invalid type, enum, tax_id, email syntax, length bounds, or missing addresses.residential", async () => {
			const { app } = createInMemoryServiceApp()
			const base = makeValidJuristicPayload()

			for (const badPayload of [
				{ ...base, type: "INDIVIDUAL" },
				{ ...base, type: "OTHER" },
				{ ...base, prefix: "MR" },
				{ ...base, acquisition_channel: "INSTAGRAM" },
				{ ...base, tax_id: "12345" },
				{ ...base, tax_id: "021556800509A" },
				{ ...base, email: "not-an-email" },
				{ ...base, first_name: "" },
				{ ...base, first_name: "a".repeat(256) },
				{ ...base, phone_no: "0".repeat(31) },
				{ ...base, line_id: "a".repeat(101) },
				{ ...base, addresses: { ...base.addresses, residential: { ...base.addresses.residential, postal_code: "12345678901" } } },
				{ ...base, addresses: { billing: null } },
			]) {
				const response = await postOwners(app, badPayload)
				expect(response.status).toBe(400)
				const body = (await response.json()) as ErrorResponseBody
				expect(typeof body.error_message).toBe("string")
			}
		})

		test("returns 400 Bad Request on invalid INDIVIDUAL wire payloads (missing personal fields, juristic prefix, invalid gender, malformed date_of_birth, unknown field)", async () => {
			const { app } = createInMemoryServiceApp()
			const base = makeValidIndividualPayload()
			const { last_name: _ln, ...withoutLastName } = base
			const { date_of_birth: _dob, ...withoutDob } = base
			const { gender: _g, ...withoutGender } = base

			for (const badPayload of [
				withoutLastName,
				withoutDob,
				withoutGender,
				{ ...base, prefix: "COMMERCIAL" },
				{ ...base, gender: "UNKNOWN" },
				{ ...base, date_of_birth: "1990/05/15" },
				{ ...base, date_of_birth: "15-05-1990" },
				{ ...base, last_name: "" },
				{ ...base, last_name: "a".repeat(101) },
				{ ...base, unknown_field: true },
			]) {
				const response = await postOwners(app, badPayload)
				expect(response.status).toBe(400)
				const body = (await response.json()) as ErrorResponseBody
				expect(typeof body.error_message).toBe("string")
			}
		})

		test("returns 422 Unprocessable Content on domain invariant violations (including impossible calendar and future date_of_birth)", async () => {
			const { app } = createInMemoryServiceApp()
			const base = makeValidJuristicPayload()
			const individual = makeValidIndividualPayload()

			const privacyFalse = await postOwners(app, { ...base, consents: { ...base.consents, privacy_policy: false } })
			expect(privacyFalse.status).toBe(422)

			const bothDefault = await postOwners(app, {
				...base,
				addresses: {
					residential: { ...base.addresses.residential, is_default: true },
					billing: { ...base.addresses.residential, is_default: true },
				},
			})
			expect(bothDefault.status).toBe(422)
			expect(await bothDefault.json()).toEqual({ error_message: "Only one address may be marked as default." })

			for (const badPayload of [
				{ ...base, first_name: "   " },
				{ ...base, phone_no: "   " },
				{ ...base, addresses: { ...base.addresses, residential: { ...base.addresses.residential, address_line: "   " } } },
				{ ...base, email: "" },
				{ ...base, email: "   " },
				{ ...base, line_id: "" },
				{ ...base, line_id: "   " },
				{ ...individual, last_name: "   " },
				{ ...individual, date_of_birth: "2026-02-30" },
				{ ...individual, date_of_birth: "2026-11-29" },
			]) {
				const response = await postOwners(app, badPayload)
				expect(response.status).toBe(422)
				const body = (await response.json()) as ErrorResponseBody
				expect(typeof body.error_message).toBe("string")
			}
		})

		test("returns 409 Conflict with exact conflicting field message", async () => {
			const messages = [
				"An active owner with this tax_id already exists.",
				"An active owner with this phone_no already exists.",
				"An active owner with this email already exists.",
				"An active owner with this line_id already exists.",
			] as const

			for (const message of messages) {
				const app = createFakeApp({
					async execute() {
						return err(new ConflictError(message, "uniq_constraint"))
					},
				})

				const response = await postOwners(app, makeValidJuristicPayload())

				expect(response.status).toBe(409)
				expect(await response.json()).toEqual({ error_message: message })
			}
		})
	})

	describe("Exception cases", () => {
		test("returns 500 Internal Server Error without leaking details and logs without PII", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "error", sinks: ["test"] }],
			})

			try {
				const app = createFakeApp({
					async execute() {
						return err(new UnexpectedError("connection refused to pg-primary", new Error("ECONNREFUSED")))
					},
				})

				const response = await postOwners(app, makeValidJuristicPayload())

				expect(response.status).toBe(500)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(await response.json()).toEqual({ error_message: "Internal Server Error" })
				expect(records).toHaveLength(1)
				expect(JSON.stringify(records[0])).not.toContain("0215568005093")
			} finally {
				await reset()
			}
		})

		test("fails before opening DB transaction when Request signal is aborted", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "warning", sinks: ["test"] }],
			})

			try {
				const { app, getUowRuns } = createInMemoryServiceApp()
				const controller = new AbortController()
				controller.abort("client closed")

				const response = await postOwners(app, makeValidJuristicPayload(), controller.signal)

				expect(response.status).toBe(499)
				expect(await response.json()).toEqual({ error_message: "Client disconnected" })
				expect(getUowRuns()).toBe(0)
				expect(records).toHaveLength(1)
				expect(records[0]?.level).toBe("warning")
				expect(JSON.stringify(records[0])).not.toContain("0215568005093")
			} finally {
				await reset()
			}
		})
	})
})

describe("GET /api/v1/owners/:id", () => {
	function makeIndividualResult(): GetOwnerByIdResult {
		return {
			id: 1,
			ownerCode: "OWN-202612-AB0001",
			type: "INDIVIDUAL",
			prefix: "MR",
			firstName: "เอกนิติ",
			lastName: "เลี้ยงหมา",
			taxId: "8627480061811",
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
				billing: {
					id: 2,
					isDefault: false,
					addressLine: "45/3 ถนนลาดพร้าว ซอย 15",
					subdistrict: "จอมพล",
					district: "จตุจักร",
					province: "กรุงเทพมหานคร",
					postalCode: "10900",
				},
			},
			consents: {
				privacyPolicy: true,
				appointment: false,
			},
			createdAt: "2025-11-20T12:10:25.000Z",
			updatedAt: "2025-11-20T12:10:25.000Z",
		}
	}

	function makeJuristicResult(): GetOwnerByIdResult {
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
		}
	}

	describe("Happy cases", () => {
		test("returns 200 OK with discriminated INDIVIDUAL profile, security headers, and no tax_id_hash or deleted_at", async () => {
			const capturedRequests: GetOwnerByIdRequest[] = []
			const app = createGetOwnerFakeApp({
				async execute(_ctx: RequestContext, req: GetOwnerByIdRequest) {
					capturedRequests.push(req)
					return ok(makeIndividualResult())
				},
			})

			const response = await getOwner(app, "1")

			expect(response.status).toBe(200)
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(capturedRequests).toEqual([{ ownerId: 1 }])
			const json = (await response.json()) as Record<string, unknown>
			expect(json).toEqual({
				id: 1,
				owner_code: "OWN-202612-AB0001",
				type: "INDIVIDUAL",
				prefix: "MR",
				first_name: "เอกนิติ",
				last_name: "เลี้ยงหมา",
				tax_id: "8627480061811",
				date_of_birth: "1990-05-15",
				gender: "MALE",
				phone_no: "0921874669",
				email: "qatest001@example.com",
				line_id: "a.line",
				acquisition_channel: "WALK_IN",
				addresses: {
					residential: {
						id: 1,
						is_default: true,
						address_line: "88/12 ซอยสุขุมวิท 55",
						subdistrict: "คลองตันเหนือ",
						district: "วัฒนา",
						province: "กรุงเทพมหานคร",
						postal_code: "10110",
					},
					billing: {
						id: 2,
						is_default: false,
						address_line: "45/3 ถนนลาดพร้าว ซอย 15",
						subdistrict: "จอมพล",
						district: "จตุจักร",
						province: "กรุงเทพมหานคร",
						postal_code: "10900",
					},
				},
				consents: {
					privacy_policy: true,
					appointment: false,
				},
				created_at: "2025-11-20T12:10:25.000Z",
				updated_at: "2025-11-20T12:10:25.000Z",
			})
			expect("tax_id_hash" in json).toBe(false)
			expect("deleted_at" in json).toBe(false)
		})

		test("returns 200 OK with discriminated JURISTIC profile and null personal/billing fields", async () => {
			const app = createGetOwnerFakeApp({
				async execute() {
					return ok(makeJuristicResult())
				},
			})

			const response = await getOwner(app, "2")

			expect(response.status).toBe(200)
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(await response.json()).toEqual({
				id: 2,
				owner_code: "OWN-20261120-0004",
				type: "JURISTIC",
				prefix: "COMMERCIAL",
				first_name: "บริษัท สยามเพ็ท จำกัด",
				last_name: null,
				tax_id: "0215568005093",
				date_of_birth: null,
				gender: null,
				phone_no: "0870957124",
				email: "qatest004@example.com",
				line_id: "c.line",
				acquisition_channel: "REFERRAL",
				addresses: {
					residential: {
						id: 4,
						is_default: true,
						address_line: "999/999 ซอยทดสอบ 99",
						subdistrict: "คลองตันเหนือ",
						district: "วัฒนา",
						province: "กรุงเทพมหานคร",
						postal_code: "10110",
					},
					billing: null,
				},
				consents: {
					privacy_policy: true,
					appointment: false,
				},
				created_at: "2025-11-20T12:10:25.000Z",
				updated_at: "2025-11-20T12:10:25.000Z",
			})
		})

		test("returns 200 OK for incomplete INDIVIDUAL owner with tax_id null, addresses.residential null, and consents false/false", async () => {
			const base = makeIndividualResult()
			if (base.type !== "INDIVIDUAL") {
				return
			}
			const incomplete: GetOwnerByIdResult = {
				...base,
				lastName: null,
				taxId: null,
				dateOfBirth: null,
				gender: null,
				addresses: { residential: null, billing: null },
				consents: { privacyPolicy: false, appointment: false },
			}
			const app = createGetOwnerFakeApp({
				async execute() {
					return ok(incomplete)
				},
			})

			const response = await getOwner(app, "1")

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({
				type: "INDIVIDUAL",
				tax_id: null,
				last_name: null,
				date_of_birth: null,
				gender: null,
				addresses: { residential: null, billing: null },
				consents: { privacy_policy: false, appointment: false },
			})
		})

		test("accepts Number.MAX_SAFE_INTEGER as valid canonical owner id", async () => {
			const capturedIds: number[] = []
			const app = createGetOwnerFakeApp({
				async execute(_ctx: RequestContext, req: GetOwnerByIdRequest) {
					capturedIds.push(req.ownerId)
					return err(new NotFoundError("Owner not found."))
				},
			})

			const response = await getOwner(app, String(Number.MAX_SAFE_INTEGER))

			expect(response.status).toBe(404)
			expect(capturedIds).toEqual([Number.MAX_SAFE_INTEGER])
		})
	})

	describe("Unhappy cases", () => {
		test("returns 400 Invalid owner id. before calling query service for non-canonical, non-positive, non-integer, or overflowing ids", async () => {
			let serviceCalls = 0
			const app = createGetOwnerFakeApp({
				async execute() {
					serviceCalls += 1
					return err(new NotFoundError("Owner not found."))
				},
			})

			for (const badId of ["0", "-1", "01", "1.5", "abc", "+1", "1%20", "9007199254740992"]) {
				const response = await getOwner(app, badId)
				expect(response.status).toBe(400)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				expect(await response.json()).toEqual({ error_message: "Invalid owner id." })
			}
			expect(serviceCalls).toBe(0)
		})

		test("returns 404 Owner not found. with security headers when owner is missing or soft-deleted", async () => {
			const app = createGetOwnerFakeApp({
				async execute() {
					return err(new NotFoundError("Owner not found."))
				},
			})

			const response = await getOwner(app, "999")

			expect(response.status).toBe(404)
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(await response.json()).toEqual({ error_message: "Owner not found." })
		})
	})

	describe("Exception cases", () => {
		test("returns 500 Internal Server Error without leaking details and logs without PII", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "error", sinks: ["test"] }],
			})

			try {
				const app = createGetOwnerFakeApp({
					async execute() {
						return err(new UnexpectedError("Failed to decrypt tax_id", new Error("auth tag mismatch")))
					},
				})

				const response = await getOwner(app, "1")

				expect(response.status).toBe(500)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				expect(await response.json()).toEqual({ error_message: "Internal Server Error" })
				expect(records).toHaveLength(1)
				expect(JSON.stringify(records[0])).not.toContain("8627480061811")
			} finally {
				await reset()
			}
		})

		test("returns 499 Client disconnected before querying read repository when Request signal is aborted", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "warning", sinks: ["test"] }],
			})

			try {
				let repoCalls = 0
				const fakeRepo: OwnerReadRepository = {
					async findActiveById() {
						repoCalls += 1
						return ok(null)
					},
					async listActive() {
						return ok({ totalItems: 0, items: [] })
					},
				}
				const fakeCipher: TaxIdCipher = {
					encrypt: () => ok("v1:unused"),
					decrypt: (v: string) => ok(v),
					hash: () => ok("0".repeat(64)),
				}
				const service = new GetOwnerByIdService(fakeRepo, fakeCipher)
				const app = createGetOwnerFakeApp(service)
				const controller = new AbortController()
				controller.abort("client closed")

				const response = await getOwner(app, "1", controller.signal)

				expect(response.status).toBe(499)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				expect(await response.json()).toEqual({ error_message: "Client disconnected" })
				expect(repoCalls).toBe(0)
				expect(records).toHaveLength(1)
				expect(records[0]?.level).toBe("warning")
			} finally {
				await reset()
			}
		})
	})
})

describe("GET /api/v1/owners", () => {
	function makeListResult(): ListOwnersResult {
		return {
			page: 1,
			limit: 20,
			totalItems: 2,
			totalPages: 1,
			hasNext: false,
			hasPrev: false,
			items: [
				{
					id: 1,
					ownerCode: "OWN-202612-AB0001",
					type: "INDIVIDUAL",
					prefix: "MR",
					firstName: "เอกนิติ",
					lastName: "เลี้ยงหมา",
					phoneNo: "0921874669",
					lineId: "a.line",
					email: "qatest001@example.com",
					taxId: "106XXXXXX7296",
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
				},
				{
					id: 2,
					ownerCode: "OWN-20261120-0002",
					type: "JURISTIC",
					prefix: "COMMERCIAL",
					firstName: "บริษัท สยามเพ็ท จำกัด",
					lastName: null,
					phoneNo: "0870957124",
					lineId: null,
					email: null,
					taxId: "0105542073726",
					acquisitionChannel: "REFERRAL",
					createdAt: "2025-11-20T14:14:00.000Z",
					address: null,
					consents: {
						privacyPolicy: true,
						appointment: false,
					},
					petCount: 0,
				},
			],
		}
	}

	describe("Happy cases", () => {
		test("returns 200 OK with default pagination, security headers, and expected response shape", async () => {
			const capturedRequests: ListOwnersRequest[] = []
			const app = createListOwnersFakeApp({
				async execute(_ctx: RequestContext, req: ListOwnersRequest) {
					capturedRequests.push(req)
					return ok(makeListResult())
				},
			})

			const response = await listOwners(app, "")

			expect(response.status).toBe(200)
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(capturedRequests).toEqual([
				{
					page: 1,
					limit: 20,
					search: null,
					type: null,
					acquisitionChannel: null,
					createdFrom: null,
					createdTo: null,
					sort: "created_at:desc",
				},
			])

			const json = (await response.json()) as ListOwnersResponse
			expect(json).toEqual({
				page: 1,
				limit: 20,
				total_items: 2,
				total_pages: 1,
				has_next: false,
				has_prev: false,
				data: [
					{
						id: 1,
						owner_code: "OWN-202612-AB0001",
						type: "INDIVIDUAL",
						prefix: "MR",
						first_name: "เอกนิติ",
						last_name: "เลี้ยงหมา",
						phone_no: "0921874669",
						line_id: "a.line",
						email: "qatest001@example.com",
						tax_id: "106XXXXXX7296",
						acquisition_channel: "WALK_IN",
						created_at: "2025-11-20T12:10:25.000Z",
						address: {
							id: 1,
							address_line: "88/12 ซอยสุขุมวิท 55",
							subdistrict: "คลองตันเหนือ",
							district: "วัฒนา",
							province: "กรุงเทพมหานคร",
							postal_code: "10110",
						},
						consents: {
							privacy_policy: true,
							appointment: false,
						},
						pet_count: 2,
					},
					{
						id: 2,
						owner_code: "OWN-20261120-0002",
						type: "JURISTIC",
						prefix: "COMMERCIAL",
						first_name: "บริษัท สยามเพ็ท จำกัด",
						last_name: null,
						phone_no: "0870957124",
						line_id: null,
						email: null,
						tax_id: "0105542073726",
						acquisition_channel: "REFERRAL",
						created_at: "2025-11-20T14:14:00.000Z",
						address: null,
						consents: {
							privacy_policy: true,
							appointment: false,
						},
						pet_count: 0,
					},
				],
			})

			const firstItem = json.data[0]
			expect(firstItem).toBeDefined()
			if (firstItem !== undefined && firstItem.address !== null) {
				expect("tax_id_hash" in firstItem).toBe(false)
				expect("deleted_at" in firstItem).toBe(false)
				expect("date_of_birth" in firstItem).toBe(false)
				expect("gender" in firstItem).toBe(false)
				expect("updated_at" in firstItem).toBe(false)
				expect("is_default" in firstItem.address).toBe(false)
			}
		})

		test("returns 200 OK with incomplete INDIVIDUAL owner (tax_id null, address null, consents false/false) alongside JURISTIC non-null tax_id", async () => {
			const baseList = makeListResult()
			const first = baseList.items[0]
			const second = baseList.items[1]
			expect(first).toBeDefined()
			expect(second).toBeDefined()
			if (first === undefined || first.type !== "INDIVIDUAL" || second === undefined) {
				return
			}
			const incompleteIndividual: ListOwnersResult["items"][number] = {
				...first,
				lastName: null,
				taxId: null,
				address: null,
				consents: { privacyPolicy: false, appointment: false },
				petCount: 1,
			}
			const app = createListOwnersFakeApp({
				async execute() {
					return ok({
						...baseList,
						items: [incompleteIndividual, second],
					})
				},
			})

			const response = await listOwners(app, "")

			expect(response.status).toBe(200)
			const json = (await response.json()) as { data: unknown[] }
			expect(json.data[0]).toMatchObject({
				type: "INDIVIDUAL",
				last_name: null,
				tax_id: null,
				address: null,
				consents: { privacy_policy: false, appointment: false },
				pet_count: 1,
			})
			expect(json.data[1]).toMatchObject({
				type: "JURISTIC",
				tax_id: "0105542073726",
			})
		})

		test("forwards trimmed search, filters, RFC 3339 dates, and treats blank search as null", async () => {
			const capturedRequests: ListOwnersRequest[] = []
			const app = createListOwnersFakeApp({
				async execute(_ctx: RequestContext, req: ListOwnersRequest) {
					capturedRequests.push(req)
					return ok(makeListResult())
				},
			})

			const params = new URLSearchParams({
				page: "3",
				limit: "10",
				search: "  เอก  ",
				type: "INDIVIDUAL",
				acquisition_channel: "LINE_OA",
				created_from: "2025-11-01T00:00:00+07:00",
				created_to: "2025-11-30T23:59:59Z",
				sort: "created_at:asc",
			})
			const response = await listOwners(app, params.toString())
			expect(response.status).toBe(200)
			expect(capturedRequests[0]).toEqual({
				page: 3,
				limit: 10,
				search: "เอก",
				type: "INDIVIDUAL",
				acquisitionChannel: "LINE_OA",
				createdFrom: new Date("2025-11-01T00:00:00+07:00"),
				createdTo: new Date("2025-11-30T23:59:59Z"),
				sort: "created_at:asc",
			})

			const blankRes = await listOwners(app, "search=%20%20%20")
			expect(blankRes.status).toBe(200)
			expect(capturedRequests[1]?.search).toBeNull()
		})
	})

	describe("Unhappy cases", () => {
		test("returns 400 Bad Request before calling service for invalid query parameters", async () => {
			let serviceCalls = 0
			const app = createListOwnersFakeApp({
				async execute() {
					serviceCalls += 1
					return ok(makeListResult())
				},
			})

			const invalidQueries = [
				"page=0",
				"page=-1",
				"page=01",
				"page=1.5",
				"page=abc",
				"page=",
				"limit=0",
				"limit=101",
				"limit=-5",
				"limit=1.5",
				"limit=",
				`search=${"a".repeat(256)}`,
				"type=OTHER",
				"acquisition_channel=INSTAGRAM",
				"sort=first_name:asc",
				"created_from=2025-11-01",
				"created_from=2025-11-01T00:00:00",
				"created_from=2025-02-30T00:00:00Z",
				"created_to=not-a-date",
				"created_from=2025-11-30T00:00:00Z&created_to=2025-11-01T00:00:00Z",
				"unknown_param=1",
			]

			for (const qs of invalidQueries) {
				const response = await listOwners(app, qs)
				expect(response.status).toBe(400)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				const body = (await response.json()) as ErrorResponseBody
				expect(typeof body.error_message).toBe("string")
				expect(body.error_message.length).toBeGreaterThan(0)
			}
			expect(serviceCalls).toBe(0)
		})
	})

	describe("Exception cases", () => {
		test("returns 500 Internal Server Error without leaking details and logs without PII", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "error", sinks: ["test"] }],
			})

			try {
				const app = createListOwnersFakeApp({
					async execute() {
						return err(new UnexpectedError("Failed to decrypt tax_id", new Error("bad tag")))
					},
				})

				const response = await listOwners(app, "search=1061234567296")

				expect(response.status).toBe(500)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				expect(await response.json()).toEqual({ error_message: "Internal Server Error" })
				expect(records).toHaveLength(1)
				expect(JSON.stringify(records[0])).not.toContain("1061234567296")
			} finally {
				await reset()
			}
		})

		test("returns 499 Client disconnected before querying read repository when Request signal is aborted", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "warning", sinks: ["test"] }],
			})

			try {
				let repoCalls = 0
				const fakeRepo: OwnerReadRepository = {
					async findActiveById() {
						return ok(null)
					},
					async listActive() {
						repoCalls += 1
						return ok({ totalItems: 0, items: [] })
					},
				}
				const fakeCipher: TaxIdCipher = {
					encrypt: () => ok("v1:unused"),
					decrypt: (v: string) => ok(v),
					hash: () => ok("0".repeat(64)),
				}
				const service = new ListOwnersService(fakeRepo, fakeCipher)
				const app = createListOwnersFakeApp(service)
				const controller = new AbortController()
				controller.abort("client closed")

				const response = await listOwners(app, "", controller.signal)

				expect(response.status).toBe(499)
				expect(await response.json()).toEqual({ error_message: "Client disconnected" })
				expect(repoCalls).toBe(0)
				expect(records).toHaveLength(1)
				expect(records[0]?.level).toBe("warning")
			} finally {
				await reset()
			}
		})
	})
})

describe("DELETE /api/v1/owners/:id", () => {
	describe("Happy cases", () => {
		test("returns 204 No Content with empty body and security headers when active owner is deleted", async () => {
			const capturedIds: number[] = []
			const app = createDeleteOwnerFakeApp({
				async execute(_ctx: RequestContext, req: DeleteOwnerRequest) {
					capturedIds.push(req.ownerId)
					return ok(undefined)
				},
			})

			const response = await deleteOwner(app, "42")

			expect(response.status).toBe(204)
			expect(await response.text()).toBe("")
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("x-frame-options")).toBe("DENY")
			expect(response.headers.get("referrer-policy")).toBe("no-referrer")
			expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(capturedIds).toEqual([42])
		})

		test("returns 204 No Content idempotently when owner is missing or already soft-deleted", async () => {
			const uow: UnitOfWork<OwnerUnitOfWorkRepos> = {
				async run<T, E>(work: (repos: OwnerUnitOfWorkRepos) => Promise<Result<T, E>>) {
					return work({
						sequences: { nextNumber: async () => ok(1) },
						owners: {
							create: async () => ok(42),
							softDeleteActive: async () => ok(false),
							findActiveForUpdate: async () => ok(null),
							applyUpdate: async () => ok(undefined),
						},
					})
				},
			}
			const service = new DeleteOwnerService(uow)
			const app = createDeleteOwnerFakeApp(service)

			const response = await deleteOwner(app, "999")

			expect(response.status).toBe(204)
			expect(await response.text()).toBe("")
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
		})

		test("accepts Number.MAX_SAFE_INTEGER as valid canonical owner id", async () => {
			const capturedIds: number[] = []
			const app = createDeleteOwnerFakeApp({
				async execute(_ctx: RequestContext, req: DeleteOwnerRequest) {
					capturedIds.push(req.ownerId)
					return ok(undefined)
				},
			})

			const response = await deleteOwner(app, String(Number.MAX_SAFE_INTEGER))

			expect(response.status).toBe(204)
			expect(capturedIds).toEqual([Number.MAX_SAFE_INTEGER])
		})
	})

	describe("Unhappy cases", () => {
		test("returns 400 Invalid owner id. before calling command service for non-canonical, non-positive, non-integer, or overflowing ids", async () => {
			let serviceCalls = 0
			const app = createDeleteOwnerFakeApp({
				async execute() {
					serviceCalls += 1
					return ok(undefined)
				},
			})

			for (const badId of ["0", "-1", "01", "1.5", "abc", "+1", "1%20", "9007199254740992"]) {
				const response = await deleteOwner(app, badId)
				expect(response.status).toBe(400)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				expect(await response.json()).toEqual({ error_message: "Invalid owner id." })
			}
			expect(serviceCalls).toBe(0)
		})

		test("returns 409 Conflict when service returns ConflictError for owner with active pets", async () => {
			const app = createDeleteOwnerFakeApp({
				async execute() {
					return err(new ConflictError("Cannot delete owner with active pets.", "pets_owner_id_fkey"))
				},
			})

			const response = await deleteOwner(app, "42")

			expect(response.status).toBe(409)
			expect(response.headers.get("x-content-type-options")).toBe("nosniff")
			expect(response.headers.get("cache-control")).toBe("no-store")
			expect(await response.json()).toEqual({ error_message: "Cannot delete owner with active pets." })
		})
	})

	describe("Exception cases", () => {
		test("returns 500 Internal Server Error without leaking details and logs without PII", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "error", sinks: ["test"] }],
			})

			try {
				const app = createDeleteOwnerFakeApp({
					async execute() {
						return err(new UnexpectedError("connection reset by peer", new Error("ECONNRESET")))
					},
				})

				const response = await deleteOwner(app, "42")

				expect(response.status).toBe(500)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				expect(await response.json()).toEqual({ error_message: "Internal Server Error" })
				expect(records).toHaveLength(1)
				expect(records[0]?.level).toBe("error")
				expect(records[0]?.properties).toMatchObject({
					errorCode: "UNEXPECTED",
					reason: "connection reset by peer",
				})
			} finally {
				await reset()
			}
		})

		test("returns 499 Client disconnected before opening DB transaction when Request signal is aborted", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "warning", sinks: ["test"] }],
			})

			try {
				let uowRuns = 0
				const uow: UnitOfWork<OwnerUnitOfWorkRepos> = {
					async run<T, E>(work: (repos: OwnerUnitOfWorkRepos) => Promise<Result<T, E>>) {
						uowRuns += 1
						return work({
							sequences: { nextNumber: async () => ok(1) },
							owners: {
								create: async () => ok(42),
								softDeleteActive: async () => ok(true),
								findActiveForUpdate: async () => ok(null),
								applyUpdate: async () => ok(undefined),
							},
						})
					},
				}
				const service = new DeleteOwnerService(uow)
				const app = createDeleteOwnerFakeApp(service)
				const controller = new AbortController()
				controller.abort("client closed")

				const response = await deleteOwner(app, "1", controller.signal)

				expect(response.status).toBe(499)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(response.headers.get("cache-control")).toBe("no-store")
				expect(await response.json()).toEqual({ error_message: "Client disconnected" })
				expect(uowRuns).toBe(0)
				expect(records).toHaveLength(1)
				expect(records[0]?.level).toBe("warning")
			} finally {
				await reset()
			}
		})
	})
})

function putOwner(app: ReturnType<typeof createApp>, id: string, body: unknown, signal?: AbortSignal) {
	const rawBody = typeof body === "string" ? body : JSON.stringify(body)
	return app.handle(
		new Request(`http://localhost/api/v1/owners/${id}`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: rawBody,
			signal: signal,
		})
	)
}

describe("PUT /api/v1/owners/:id", () => {
	describe("Happy cases", () => {
		test("returns 204 No Content with empty body and security headers for INDIVIDUAL and JURISTIC payloads including omitted optional fields", async () => {
			const captured: UpdateOwnerRequest[] = []
			const app = createUpdateOwnerFakeApp({
				async execute(_ctx: RequestContext, req: UpdateOwnerRequest) {
					captured.push(req)
					return ok(undefined)
				},
			})

			const individualBody = makeValidIndividualPayload()
			const res1 = await putOwner(app, "42", individualBody)
			expect(res1.status).toBe(204)
			expect(await res1.text()).toBe("")
			expect(res1.headers.get("x-content-type-options")).toBe("nosniff")
			expect(res1.headers.get("cache-control")).toBe("no-store")

			const { email: _e, line_id: _l, ...juristicRest } = makeValidJuristicPayload()
			const juristicOmitted = {
				...juristicRest,
				addresses: {
					residential: juristicRest.addresses.residential,
				},
			}
			const res2 = await putOwner(app, "7", juristicOmitted)
			expect(res2.status).toBe(204)
			expect(await res2.text()).toBe("")
			expect(res2.headers.get("x-content-type-options")).toBe("nosniff")
			expect(res2.headers.get("cache-control")).toBe("no-store")

			expect(captured).toHaveLength(2)
			expect(captured[0]?.ownerId).toBe(42)
			expect(captured[1]?.ownerId).toBe(7)
			expect(captured[1]?.email).toBeUndefined()
			expect(captured[1]?.lineId).toBeUndefined()
		})
	})

	describe("Unhappy cases", () => {
		test("returns 400 Invalid owner id. without calling service for bad path ids", async () => {
			let calls = 0
			const app = createUpdateOwnerFakeApp({
				async execute() {
					calls += 1
					return ok(undefined)
				},
			})

			for (const badId of ["0", "-1", "01", "1.5", "abc", "+1", "9007199254740992"]) {
				const res = await putOwner(app, badId, makeValidIndividualPayload())
				expect(res.status).toBe(400)
				expect(await res.json()).toEqual({ error_message: "Invalid owner id." })
			}
			expect(calls).toBe(0)
		})

		test("returns 400 without calling service on malformed JSON, unknown fields, and TypeBox wire failures", async () => {
			let calls = 0
			const app = createUpdateOwnerFakeApp({
				async execute() {
					calls += 1
					return ok(undefined)
				},
			})

			const malformed = await putOwner(app, "1", "{bad-json")
			expect(malformed.status).toBe(400)

			const withOwnerCode = await putOwner(app, "1", { ...makeValidIndividualPayload(), owner_code: "OWN-202612-AB0001" })
			expect(withOwnerCode.status).toBe(400)

			const juristicWithLastName = await putOwner(app, "1", { ...makeValidJuristicPayload(), last_name: "extra" })
			expect(juristicWithLastName.status).toBe(400)

			const badTaxId = await putOwner(app, "1", { ...makeValidIndividualPayload(), tax_id: "123" })
			expect(badTaxId.status).toBe(400)

			const base = makeValidIndividualPayload()
			for (const badConsents of [
				{ ...base.consents, marketing: true },
				{ ...base.consents, media: false },
				{ ...base.consents, research: false },
				{ appointment: true },
				{ privacy_policy: true },
				{ privacy_policy: "true", appointment: true },
				{ privacy_policy: true, appointment: 1 },
				{ privacy_policy: true, appointment: null },
			]) {
				const badConsentRes = await putOwner(app, "1", { ...base, consents: badConsents })
				expect(badConsentRes.status).toBe(400)
			}

			expect(calls).toBe(0)
		})

		test("maps DomainValidationError to 422, NotFoundError to 404, and ConflictError to 409", async () => {
			const app422 = createUpdateOwnerFakeApp({
				async execute() {
					return err(new DomainValidationError("Owner type cannot be changed."))
				},
			})
			const res422 = await putOwner(app422, "1", makeValidIndividualPayload())
			expect(res422.status).toBe(422)
			expect(await res422.json()).toEqual({ error_message: "Owner type cannot be changed." })

			const app404 = createUpdateOwnerFakeApp({
				async execute() {
					return err(new NotFoundError("Owner not found."))
				},
			})
			const res404 = await putOwner(app404, "1", makeValidIndividualPayload())
			expect(res404.status).toBe(404)
			expect(await res404.json()).toEqual({ error_message: "Owner not found." })

			const app409 = createUpdateOwnerFakeApp({
				async execute() {
					return err(new ConflictError("An active owner with this phone_no already exists.", "uniq_owners_phone_no_live"))
				},
			})
			const res409 = await putOwner(app409, "1", makeValidIndividualPayload())
			expect(res409.status).toBe(409)
			expect(await res409.json()).toEqual({ error_message: "An active owner with this phone_no already exists." })
		})

		test("returns 422 Unprocessable Content via real UpdateOwnerService when consents.privacy_policy is false", async () => {
			let uowRuns = 0
			const uow: UnitOfWork<OwnerUnitOfWorkRepos> = {
				async run<T, E>(work: (repos: OwnerUnitOfWorkRepos) => Promise<Result<T, E>>) {
					uowRuns += 1
					return work({
						sequences: { nextNumber: async () => ok(1) },
						owners: {
							create: async () => ok(1),
							softDeleteActive: async () => ok(true),
							findActiveForUpdate: async () => ok(null),
							applyUpdate: async () => ok(undefined),
						},
					})
				},
			}
			const fakeCipher: TaxIdCipher = {
				encrypt: (plainTaxId: string) => ok(`v1:enc:${plainTaxId}`),
				decrypt: (encryptedTaxId: string) => ok(encryptedTaxId.replace(/^v1:enc:/, "")),
				hash: (plainTaxId: string) => ok(`hash:${plainTaxId}`.padEnd(64, "0")),
			}
			const service = new UpdateOwnerService(uow, { now: () => new Date("2026-11-28T10:00:00.000Z") }, fakeCipher)
			const app = createUpdateOwnerFakeApp(service)
			const base = makeValidIndividualPayload()

			const res = await putOwner(app, "1", { ...base, consents: { privacy_policy: false, appointment: true } })

			expect(res.status).toBe(422)
			expect(await res.json()).toEqual({ error_message: "Privacy policy consent must be granted." })
			expect(uowRuns).toBe(0)
		})
	})

	describe("Exception cases", () => {
		test("returns 499 Client disconnected when service returns RequestAbortedError", async () => {
			const app = createUpdateOwnerFakeApp({
				async execute() {
					return err(new RequestAbortedError("Client disconnected", new Error("abort")))
				},
			})
			const res = await putOwner(app, "1", makeValidIndividualPayload())
			expect(res.status).toBe(499)
			expect(await res.json()).toEqual({ error_message: "Client disconnected" })
		})

		test("returns 500 Internal Server Error and logs PII-free error on UnexpectedError", async () => {
			const records: LogRecord[] = []
			await configure({
				reset: true,
				contextLocalStorage: new AsyncLocalStorage(),
				sinks: {
					test: (record: LogRecord) => {
						records.push(record)
					},
				},
				loggers: [{ category: ["app", "owner"], lowestLevel: "error", sinks: ["test"] }],
			})

			try {
				const app = createUpdateOwnerFakeApp({
					async execute() {
						return err(new UnexpectedError("db connection lost", new Error("ECONNRESET")))
					},
				})
				const res = await putOwner(app, "1", makeValidIndividualPayload())
				expect(res.status).toBe(500)
				expect(await res.json()).toEqual({ error_message: "Internal Server Error" })
				expect(records).toHaveLength(1)
				expect(records[0]?.level).toBe("error")
				expect(records[0]?.properties).toMatchObject({
					errorCode: "UNEXPECTED",
					reason: "db connection lost",
				})
			} finally {
				await reset()
			}
		})
	})
})
