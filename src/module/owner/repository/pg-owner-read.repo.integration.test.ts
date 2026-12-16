import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { Kysely, sql } from "kysely"
import { PostgresJSDialect } from "kysely-postgres-js"
import postgres from "postgres"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { AesGcmTaxIdCipher } from "src/module/owner/aes-gcm-tax-id-cipher"
import type { OwnerUnitOfWorkRepos } from "src/module/owner/domain/owner.repo"
import {
	type Clock,
	type RegisterIndividualOwnerRequest,
	type RegisterJuristicOwnerRequest,
	RegisterOwnerService,
} from "src/module/owner/use-case/command/register-owner/register-owner.service"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"
import { PgOwnerReadRepository } from "./pg-owner-read.repo"
import { PgOwnerRepository } from "./pg-owner.repo"

let pg: TestPostgres
let roDb: Kysely<DB>

const TEST_ENCRYPTION_KEY = new Uint8Array(32).fill(0x11)
const TEST_HMAC_KEY = new Uint8Array(32).fill(0x22)
const cipher = new AesGcmTaxIdCipher({ encryptionKey: TEST_ENCRYPTION_KEY, hmacKey: TEST_HMAC_KEY })

function createRegisterService(nowIso: string) {
	const uow = new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(pg.db, (tx) => ({
		owners: new PgOwnerRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	const clock: Clock = { now: () => new Date(nowIso) }
	return new RegisterOwnerService(uow, clock, cipher, { nextTwoLetters: () => "AB" })
}

function makeCtx(): RequestContext {
	return { signal: new AbortController().signal, actor: null }
}

function makeIndividualRequest(overrides: Partial<RegisterIndividualOwnerRequest>): RegisterIndividualOwnerRequest {
	return {
		type: "INDIVIDUAL",
		prefix: "MR",
		firstName: "เอกนิติ",
		lastName: "เลี้ยงหมา",
		taxId: "8627480061811",
		dateOfBirth: "1990-05-15",
		gender: "MALE",
		phoneNo: "0921874669",
		email: "ekanit@example.com",
		lineId: "ekanit.line",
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
			billing: {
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
		...overrides,
	}
}

function makeJuristicRequest(overrides: Partial<RegisterJuristicOwnerRequest>): RegisterJuristicOwnerRequest {
	return {
		type: "JURISTIC",
		prefix: "COMMERCIAL",
		firstName: "บริษัท สยามเพ็ท จำกัด",
		taxId: "0215568005093",
		phoneNo: "0870957124",
		email: "admin@siampet.co.th",
		lineId: "siampet.line",
		acquisitionChannel: "REFERRAL",
		addresses: {
			residential: {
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
		...overrides,
	}
}

beforeAll(async () => {
	pg = await startTestPostgres()
	roDb = new Kysely<DB>({
		dialect: new PostgresJSDialect({
			postgres: postgres(pg.connectionUri, {
				connection: {
					default_transaction_read_only: true,
				},
			}),
		}),
	})
})

afterAll(async () => {
	if (roDb !== undefined) {
		await roDb.destroy()
	}
	if (pg !== undefined) {
		await pg.stop()
	}
})

beforeEach(async () => {
	await sql`TRUNCATE TABLE owner_consents, owner_addresses, owners, running_number_sequences RESTART IDENTITY CASCADE`.execute(pg.db)
})

describe("PgOwnerReadRepository (Postgres integration)", () => {
	describe("findActiveById", () => {
		describe("Happy cases", () => {
			test("runs on a read-only session (default_transaction_read_only = on) and retrieves active INDIVIDUAL owner with addresses, consents, and YYYY-MM-DD dateOfBirth", async () => {
				const roFlag = await sql<{ default_transaction_read_only: string }>`SHOW default_transaction_read_only`.execute(roDb)
				expect(roFlag.rows[0]?.default_transaction_read_only).toBe("on")

				const register = createRegisterService("2026-11-28T10:00:00.000Z")
				const created = await register.execute(makeCtx(), makeIndividualRequest({}))
				expect(created.isOk()).toBe(true)
				const ownerId = created._unsafeUnwrap().id

				const repo = new PgOwnerReadRepository(roDb)
				const result = await repo.findActiveById(makeCtx(), ownerId)

				expect(result.isOk()).toBe(true)
				const owner = result._unsafeUnwrap()
				expect(owner).not.toBeNull()
				if (owner !== null && owner.type === "INDIVIDUAL") {
					expect(owner.id).toBe(ownerId)
					expect(owner.ownerCode).toBe("OWN-202611-AB0001")
					expect(owner.prefix).toBe("MR")
					expect(owner.firstName).toBe("เอกนิติ")
					expect(owner.lastName).toBe("เลี้ยงหมา")
					expect(owner.taxId).not.toBeNull()
					if (owner.taxId === null) {
						return
					}
					expect(owner.taxId.startsWith("v1:")).toBe(true)
					expect(owner.dateOfBirth).toBe("1990-05-15")
					expect(owner.gender).toBe("MALE")
					expect(owner.phoneNo).toBe("0921874669")
					expect(owner.email).toBe("ekanit@example.com")
					expect(owner.lineId).toBe("ekanit.line")
					expect(owner.acquisitionChannel).toBe("WALK_IN")
					expect(owner.addresses.residential).toEqual({
						id: expect.any(Number),
						isDefault: true,
						addressLine: "88/12 ซอยสุขุมวิท 55",
						subdistrict: "คลองตันเหนือ",
						district: "วัฒนา",
						province: "กรุงเทพมหานคร",
						postalCode: "10110",
					})
					expect(owner.addresses.billing).toEqual({
						id: expect.any(Number),
						isDefault: false,
						addressLine: "45/3 ถนนลาดพร้าว ซอย 15",
						subdistrict: "จอมพล",
						district: "จตุจักร",
						province: "กรุงเทพมหานคร",
						postalCode: "10900",
					})
					expect(owner.consents).toEqual({
						privacyPolicy: true,
						appointment: false,
					})
					expect(owner.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
					expect(owner.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
				}
			})

			test("handles nullable last_name, date_of_birth, and gender for INDIVIDUAL owner", async () => {
				const hash = cipher.hash("8627480061811")._unsafeUnwrap()
				const encrypted = cipher.encrypt("8627480061811")._unsafeUnwrap()
				const inserted = await pg.db
					.insertInto("owners")
					.values({
						code: "OWN-20261128-0001",
						type: "INDIVIDUAL",
						prefix: "MS",
						first_name: "สมศรี",
						last_name: null,
						tax_id: encrypted,
						tax_id_hash: hash,
						date_of_birth: null,
						gender: null,
						phone_no: "0811111111",
						email: null,
						line_id: null,
						acquisition_channel: "LINE_OA",
					})
					.returning("id")
					.executeTakeFirstOrThrow()

				const repo = new PgOwnerReadRepository(roDb)
				const result = await repo.findActiveById(makeCtx(), Number(inserted.id))

				expect(result.isOk()).toBe(true)
				const owner = result._unsafeUnwrap()
				expect(owner?.type).toBe("INDIVIDUAL")
				if (owner !== null && owner.type === "INDIVIDUAL") {
					expect(owner.ownerCode).toBe("OWN-20261128-0001")
					expect(owner.lastName).toBeNull()
					expect(owner.dateOfBirth).toBeNull()
					expect(owner.gender).toBeNull()
					expect(owner.email).toBeNull()
					expect(owner.lineId).toBeNull()
					expect(owner.addresses).toEqual({ residential: null, billing: null })
					expect(owner.consents).toEqual({
						privacyPolicy: false,
						appointment: false,
					})
				}
			})

			test("returns incomplete emergency INDIVIDUAL owner with taxId null, null addresses, and consents false/false", async () => {
				const inserted = await pg.db
					.insertInto("owners")
					.values({
						code: "OWN-202612-EM0010",
						type: "INDIVIDUAL",
						prefix: "MR",
						first_name: "ฉุกเฉิน",
						last_name: null,
						tax_id: null,
						tax_id_hash: null,
						date_of_birth: null,
						gender: null,
						phone_no: "0812345678",
						email: null,
						line_id: null,
						acquisition_channel: "WALK_IN",
					})
					.returning("id")
					.executeTakeFirstOrThrow()

				const repo = new PgOwnerReadRepository(roDb)
				const result = await repo.findActiveById(makeCtx(), Number(inserted.id))

				expect(result.isOk()).toBe(true)
				if (result.isOk() && result.value !== null && result.value.type === "INDIVIDUAL") {
					expect(result.value.taxId).toBeNull()
					expect(result.value.lastName).toBeNull()
					expect(result.value.dateOfBirth).toBeNull()
					expect(result.value.gender).toBeNull()
					expect(result.value.addresses).toEqual({ residential: null, billing: null })
					expect(result.value.consents).toEqual({ privacyPolicy: false, appointment: false })
				}
			})

			test("retrieves active JURISTIC owner, excludes soft-deleted addresses, and resolves latest consents by (consented_at DESC, id DESC)", async () => {
				const register = createRegisterService("2026-11-28T10:00:00.000Z")
				const created = await register.execute(
					makeCtx(),
					makeJuristicRequest({
						addresses: {
							residential: {
								isDefault: true,
								addressLine: "1/1 Res",
								subdistrict: "Sub1",
								district: "Dist1",
								province: "Prov1",
								postalCode: "10110",
							},
							billing: {
								isDefault: false,
								addressLine: "2/2 Bill",
								subdistrict: "Sub2",
								district: "Dist2",
								province: "Prov2",
								postalCode: "10200",
							},
						},
					})
				)
				const ownerId = created._unsafeUnwrap().id

				// Soft-delete billing address
				await pg.db
					.updateTable("owner_addresses")
					.set({ deleted_at: sql`NOW()`, is_default: false })
					.where("owner_id", "=", String(ownerId))
					.where("type", "=", "BILLING")
					.execute()

				// Append consent history strictly newer than NOW():
				// - PRIVACY_POLICY: identical consented_at (t1) -> higher id (true) wins tie-break
				// - APPOINTMENT: t2 inserted before t1 with t2 > t1 -> newer consented_at (true) wins over higher id
				const nowMs = Date.now()
				const t1 = new Date(nowMs + 60_000).toISOString()
				const t2 = new Date(nowMs + 120_000).toISOString()
				await pg.db
					.insertInto("owner_consents")
					.values([
						{ owner_id: ownerId, type: "PRIVACY_POLICY", is_granted: false, consented_at: t1 },
						{ owner_id: ownerId, type: "PRIVACY_POLICY", is_granted: true, consented_at: t1 },
						{ owner_id: ownerId, type: "APPOINTMENT", is_granted: true, consented_at: t2 },
						{ owner_id: ownerId, type: "APPOINTMENT", is_granted: false, consented_at: t1 },
					])
					.execute()

				const repo = new PgOwnerReadRepository(roDb)
				const result = await repo.findActiveById(makeCtx(), ownerId)

				expect(result.isOk()).toBe(true)
				const owner = result._unsafeUnwrap()
				expect(owner?.type).toBe("JURISTIC")
				if (owner !== null && owner.type === "JURISTIC") {
					expect(owner.taxId).toBe("0215568005093")
					expect(owner.lastName).toBeNull()
					expect(owner.dateOfBirth).toBeNull()
					expect(owner.gender).toBeNull()
					expect(owner.addresses.residential).not.toBeNull()
					expect(owner.addresses.billing).toBeNull()
					expect(owner.consents).toEqual({
						privacyPolicy: true,
						appointment: true,
					})
				}

				// Remove APPOINTMENT rows to verify unrecorded category defaults to false
				await pg.db.deleteFrom("owner_consents").where("owner_id", "=", String(ownerId)).where("type", "=", "APPOINTMENT").execute()
				const withoutAppointment = await repo.findActiveById(makeCtx(), ownerId)
				expect(withoutAppointment.isOk()).toBe(true)
				const ownerWithoutAppointment = withoutAppointment._unsafeUnwrap()
				if (ownerWithoutAppointment !== null) {
					expect(ownerWithoutAppointment.consents).toEqual({
						privacyPolicy: true,
						appointment: false,
					})
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns null when owner does not exist or has been soft-deleted", async () => {
				const repo = new PgOwnerReadRepository(roDb)
				const missing = await repo.findActiveById(makeCtx(), 999999)
				expect(missing.isOk()).toBe(true)
				expect(missing._unsafeUnwrap()).toBeNull()

				const register = createRegisterService("2026-11-28T10:00:00.000Z")
				const created = await register.execute(makeCtx(), makeJuristicRequest({}))
				const ownerId = created._unsafeUnwrap().id

				await pg.db.updateTable("owners").set({ deleted_at: sql`NOW()` }).where("id", "=", String(ownerId)).execute()

				const softDeleted = await repo.findActiveById(makeCtx(), ownerId)
				expect(softDeleted.isOk()).toBe(true)
				expect(softDeleted._unsafeUnwrap()).toBeNull()
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when RequestContext.signal is aborted", async () => {
				const controller = new AbortController()
				controller.abort("client closed")

				const repo = new PgOwnerReadRepository(roDb)
				const result = await repo.findActiveById({ signal: controller.signal, actor: null }, 1)

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
			})

			test("returns UnexpectedError when database query fails", async () => {
				const closedDb = new Kysely<DB>({
					dialect: new PostgresJSDialect({
						postgres: postgres("postgres://invalid:invalid@127.0.0.1:1/invalid", {
							connect_timeout: 1,
						}),
					}),
				})

				try {
					const repo = new PgOwnerReadRepository(closedDb)
					const result = await repo.findActiveById(makeCtx(), 1)
					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(UnexpectedError)
					}
				} finally {
					await closedDb.destroy()
				}
			})

			test("returns UnexpectedError when an unrecognized owner_consents.type exists in Postgres", async () => {
				const register = createRegisterService("2026-11-28T10:00:00.000Z")
				const created = await register.execute(makeCtx(), makeJuristicRequest({}))
				const ownerId = created._unsafeUnwrap().id

				await sql`ALTER TABLE owner_consents DROP CONSTRAINT chk_owner_consents_type`.execute(pg.db)
				try {
					await pg.db
						.insertInto("owner_consents")
						.values({
							owner_id: ownerId,
							type: "MARKETING",
							is_granted: true,
						})
						.execute()

					const repo = new PgOwnerReadRepository(roDb)
					const result = await repo.findActiveById(makeCtx(), ownerId)

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(UnexpectedError)
					}
				} finally {
					await pg.db.deleteFrom("owner_consents").where("type", "=", "MARKETING").execute()
					await sql`ALTER TABLE owner_consents ADD CONSTRAINT chk_owner_consents_type CHECK (type IN ('PRIVACY_POLICY', 'APPOINTMENT'))`.execute(pg.db)
				}
			})
		})
	})
})
