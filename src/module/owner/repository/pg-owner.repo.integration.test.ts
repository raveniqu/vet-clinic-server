import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { sql } from "kysely"
import { err } from "neverthrow"

import { ConflictError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { AesGcmTaxIdCipher } from "src/module/owner/aes-gcm-tax-id-cipher"
import type { OwnerUnitOfWorkRepos } from "src/module/owner/domain/owner.repo"
import {
	type Clock,
	type RegisterIndividualOwnerRequest,
	type RegisterJuristicOwnerRequest,
	RegisterOwnerService,
} from "src/module/owner/use-case/command/register-owner/register-owner.service"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"
import { PgOwnerReadRepository } from "./pg-owner-read.repo"
import { PgOwnerRepository } from "./pg-owner.repo"

let pg: TestPostgres

const TEST_ENCRYPTION_KEY = new Uint8Array(32).fill(0x11)
const TEST_HMAC_KEY = new Uint8Array(32).fill(0x22)
const cipher = new AesGcmTaxIdCipher({ encryptionKey: TEST_ENCRYPTION_KEY, hmacKey: TEST_HMAC_KEY })

function createService(nowIso: string) {
	return createServiceWithLetters(nowIso, "AB")
}

function createServiceWithLetters(nowIso: string, nextLetters: string) {
	const uow = new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(pg.db, (tx) => ({
		owners: new PgOwnerRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	const clock: Clock = { now: () => new Date(nowIso) }
	return new RegisterOwnerService(uow, clock, cipher, { nextTwoLetters: () => nextLetters })
}

function makeJuristicRequest(overrides: Partial<RegisterJuristicOwnerRequest>): RegisterJuristicOwnerRequest {
	return {
		type: "JURISTIC",
		prefix: "COMMERCIAL",
		firstName: "บริษัท สยามเพ็ท จำกัด",
		taxId: "0215568005093",
		phoneNo: "0870957124",
		email: "Admin@SiamPet.CO.TH",
		lineId: "siampet.line",
		acquisitionChannel: "REFERRAL",
		addresses: {
			residential: {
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
		email: "Ekanit@Example.COM",
		lineId: "ekanit.line",
		acquisitionChannel: "WALK_IN",
		addresses: {
			residential: {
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
	}
}

function makeCtx(): RequestContext {
	return { signal: new AbortController().signal, actor: null }
}

beforeAll(async () => {
	pg = await startTestPostgres()
})

afterAll(async () => {
	if (pg !== undefined) {
		await pg.stop()
	}
})

beforeEach(async () => {
	await sql`TRUNCATE TABLE owner_consents, owner_addresses, owners, running_number_sequences RESTART IDENTITY CASCADE`.execute(pg.db)
})

describe("PgOwnerRepository & PgRunningNumberSequenceRepository (Postgres integration)", () => {
	describe("Happy cases", () => {
		test("commits JURISTIC owner, default residential address, and 2 PDPA consents with shared timestamp", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")

			const res = await service.execute(makeCtx(), makeJuristicRequest({}))

			expect(res.isOk()).toBe(true)
			if (res.isOk()) {
				expect(Number.isSafeInteger(res.value.id)).toBe(true)
				expect(res.value.id).toBeGreaterThanOrEqual(1)

				const ownerRows = await pg.db.selectFrom("owners").selectAll().where("id", "=", String(res.value.id)).execute()
				expect(ownerRows).toHaveLength(1)
				expect(ownerRows[0]?.code).toBe("OWN-202611-AB0001")
				expect(ownerRows[0]?.type).toBe("JURISTIC")
				expect(ownerRows[0]?.tax_id).toBe("0215568005093")
				expect(ownerRows[0]?.tax_id_hash).toBeNull()
				expect(ownerRows[0]?.last_name).toBeNull()
				expect(ownerRows[0]?.date_of_birth).toBeNull()
				expect(ownerRows[0]?.gender).toBeNull()
				expect(ownerRows[0]?.email).toBe("admin@siampet.co.th")

				const addressRows = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(res.value.id)).execute()
				expect(addressRows).toHaveLength(1)
				expect(addressRows[0]?.type).toBe("RESIDENTIAL")
				expect(addressRows[0]?.is_default).toBe(true)

				const consentRows = await pg.db.selectFrom("owner_consents").selectAll().where("owner_id", "=", String(res.value.id)).orderBy("id", "asc").execute()
				expect(consentRows).toHaveLength(2)
				const timestamps = new Set(consentRows.map((c) => c.consented_at.getTime()))
				expect(timestamps.size).toBe(1)
				expect(consentRows.map((c) => [c.type, c.is_granted])).toEqual([
					["PRIVACY_POLICY", true],
					["APPOINTMENT", false],
				])
			}
		})

		test("commits INDIVIDUAL owner with encrypted tax_id, HMAC-SHA256 tax_id_hash, personal fields, address, and 2 consents", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")

			const res = await service.execute(makeCtx(), makeIndividualRequest({}))

			expect(res.isOk()).toBe(true)
			if (res.isOk()) {
				const row = await pg.db.selectFrom("owners").selectAll().where("id", "=", String(res.value.id)).executeTakeFirstOrThrow()
				expect(row.code).toBe("OWN-202611-AB0001")
				expect(row.type).toBe("INDIVIDUAL")
				expect(row.prefix).toBe("MR")
				expect(row.first_name).toBe("เอกนิติ")
				expect(row.last_name).toBe("เลี้ยงหมา")
				expect(row.gender).toBe("MALE")
				expect(row.email).toBe("ekanit@example.com")
				expect(row.date_of_birth).toBeInstanceOf(Date)
				expect(row.date_of_birth?.toISOString().slice(0, 10)).toBe("1990-05-15")

				expect(row.tax_id).not.toBeNull()
				if (row.tax_id === null) {
					return
				}
				expect(row.tax_id).not.toBe("8627480061811")
				expect(row.tax_id.startsWith("v1:")).toBe(true)
				const decrypted = cipher.decrypt(row.tax_id)
				expect(decrypted.isOk()).toBe(true)
				if (decrypted.isOk()) {
					expect(decrypted.value).toBe("8627480061811")
				}

				const expectedHash = cipher.hash("8627480061811")
				expect(expectedHash.isOk()).toBe(true)
				if (expectedHash.isOk()) {
					expect(row.tax_id_hash).toBe(expectedHash.value)
					expect(row.tax_id_hash).toMatch(/^[0-9a-f]{64}$/)
				}

				const addressRows = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(res.value.id)).execute()
				expect(addressRows).toHaveLength(1)
				const consentRows = await pg.db.selectFrom("owner_consents").selectAll().where("owner_id", "=", String(res.value.id)).orderBy("id", "asc").execute()
				expect(consentRows).toHaveLength(2)
				expect(consentRows.map((c) => [c.type, c.is_granted])).toEqual([
					["PRIVACY_POLICY", true],
					["APPOINTMENT", false],
				])
			}
		})

		test("persists both residential and billing addresses with billing marked default", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")

			const res = await service.execute(
				makeCtx(),
				makeJuristicRequest({
					addresses: {
						residential: {
							isDefault: false,
							addressLine: "1/1 Residential",
							subdistrict: "Sub1",
							district: "Dist1",
							province: "Prov1",
							postalCode: "10110",
						},
						billing: {
							isDefault: true,
							addressLine: "2/2 Billing",
							subdistrict: "Sub2",
							district: "Dist2",
							province: "Prov2",
							postalCode: "10200",
						},
					},
				})
			)

			expect(res.isOk()).toBe(true)
			if (res.isOk()) {
				const addressRows = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(res.value.id)).orderBy("type", "asc").execute()
				expect(addressRows).toHaveLength(2)
				expect(addressRows.map((a) => [a.type, a.is_default])).toEqual([
					["BILLING", true],
					["RESIDENTIAL", false],
				])
			}
		})

		test("generates distinct sequential Owner Codes under concurrent registrations", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")

			const results = await Promise.all(
				[1, 2, 3, 4, 5].map((n) =>
					service.execute(
						makeCtx(),
						makeJuristicRequest({
							taxId: `021556800509${n}`,
							phoneNo: `087095712${n}`,
							email: `owner${n}@siampet.co.th`,
							lineId: `line.${n}`,
						})
					)
				)
			)

			for (const res of results) {
				expect(res.isOk()).toBe(true)
			}

			const rows = await pg.db.selectFrom("owners").select(["code"]).orderBy("code", "asc").execute()
			expect(rows.map((r) => r.code)).toEqual(["OWN-202611-AB0001", "OWN-202611-AB0002", "OWN-202611-AB0003", "OWN-202611-AB0004", "OWN-202611-AB0005"])
		})

		test("accumulates monthly sequence across different days in the same month and resets on month rollover", async () => {
			const day5Service = createServiceWithLetters("2026-11-05T10:00:00.000Z", "AA")
			const day28Service = createServiceWithLetters("2026-11-28T10:00:00.000Z", "BB")
			const decService = createServiceWithLetters("2026-12-01T10:00:00.000Z", "CC")

			const r1 = await day5Service.execute(makeCtx(), makeJuristicRequest({ taxId: "0215568005091", phoneNo: "0890000001", email: "nov1@example.com", lineId: "nov1" }))
			const r2 = await day28Service.execute(makeCtx(), makeJuristicRequest({ taxId: "0215568005092", phoneNo: "0890000002", email: "nov2@example.com", lineId: "nov2" }))
			const r3 = await decService.execute(makeCtx(), makeJuristicRequest({ taxId: "0215568005093", phoneNo: "0890000003", email: "dec1@example.com", lineId: "dec1" }))

			expect(r1.isOk()).toBe(true)
			expect(r2.isOk()).toBe(true)
			expect(r3.isOk()).toBe(true)

			const ownerRows = await pg.db.selectFrom("owners").select(["code"]).orderBy("id", "asc").execute()
			expect(ownerRows.map((r) => r.code)).toEqual(["OWN-202611-AA0001", "OWN-202611-BB0002", "OWN-202612-CC0001"])

			const seqRows = await pg.db.selectFrom("running_number_sequences").select(["prefix", "sequence_date", "last_number"]).orderBy("sequence_date", "asc").execute()
			expect(seqRows).toHaveLength(2)
			expect(seqRows.map((r) => ({ prefix: r.prefix, date: r.sequence_date.toISOString().slice(0, 10), last: r.last_number }))).toEqual([
				{ prefix: "OWN", date: "2026-11-01", last: "2" },
				{ prefix: "OWN", date: "2026-12-01", last: "1" },
			])
		})

		test("allows re-registration using tax_id, phone_no, email, and line_id of a soft-deleted owner (both JURISTIC and INDIVIDUAL)", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")

			const firstJuristic = await service.execute(makeCtx(), makeJuristicRequest({}))
			expect(firstJuristic.isOk()).toBe(true)
			if (firstJuristic.isOk()) {
				await pg.db.updateTable("owners").set({ deleted_at: sql`NOW()` }).where("id", "=", String(firstJuristic.value.id)).execute()
			}

			const secondJuristic = await service.execute(makeCtx(), makeJuristicRequest({}))
			expect(secondJuristic.isOk()).toBe(true)
			if (firstJuristic.isOk() && secondJuristic.isOk()) {
				expect(secondJuristic.value.id).not.toBe(firstJuristic.value.id)
			}

			const firstIndividual = await service.execute(makeCtx(), makeIndividualRequest({}))
			expect(firstIndividual.isOk()).toBe(true)
			if (firstIndividual.isOk()) {
				await pg.db.updateTable("owners").set({ deleted_at: sql`NOW()` }).where("id", "=", String(firstIndividual.value.id)).execute()
			}

			const secondIndividual = await service.execute(makeCtx(), makeIndividualRequest({}))
			expect(secondIndividual.isOk()).toBe(true)
			if (firstIndividual.isOk() && secondIndividual.isOk()) {
				expect(secondIndividual.value.id).not.toBe(firstIndividual.value.id)
				const firstRow = await pg.db.selectFrom("owners").select(["tax_id", "tax_id_hash"]).where("id", "=", String(firstIndividual.value.id)).executeTakeFirstOrThrow()
				const secondRow = await pg.db.selectFrom("owners").select(["tax_id", "tax_id_hash"]).where("id", "=", String(secondIndividual.value.id)).executeTakeFirstOrThrow()
				expect(secondRow.tax_id).not.toBe(firstRow.tax_id)
				expect(secondRow.tax_id_hash).toBe(firstRow.tax_id_hash)
			}
		})
	})

	describe("Unhappy cases", () => {
		test("maps duplicate active tax_id (INDIVIDUAL blind index) to 409 and rolls back sequence increment", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")

			const initial = await service.execute(makeCtx(), makeIndividualRequest({}))
			expect(initial.isOk()).toBe(true)

			const duplicateTaxId = await service.execute(
				makeCtx(),
				makeIndividualRequest({
					phoneNo: "0890000001",
					email: "other@example.com",
					lineId: "other.line",
				})
			)
			expect(duplicateTaxId.isErr()).toBe(true)
			if (duplicateTaxId.isErr()) {
				expect(duplicateTaxId.error).toBeInstanceOf(ConflictError)
				expect(duplicateTaxId.error.message).toBe("An active owner with this tax_id already exists.")
			}

			const nextValid = await service.execute(
				makeCtx(),
				makeIndividualRequest({
					taxId: "8627480061812",
					phoneNo: "0890000002",
					email: "next@example.com",
					lineId: "next.line",
				})
			)
			expect(nextValid.isOk()).toBe(true)
			if (nextValid.isOk()) {
				const row = await pg.db.selectFrom("owners").select(["code"]).where("id", "=", String(nextValid.value.id)).executeTakeFirst()
				expect(row?.code).toBe("OWN-202611-AB0002")
			}
		})

		test("maps duplicate active tax_id (JURISTIC), phone_no, email (case-insensitive), and line_id to 409 messages and rolls back sequence increment", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")

			const initial = await service.execute(makeCtx(), makeJuristicRequest({}))
			expect(initial.isOk()).toBe(true)

			const cases = [
				{
					label: "tax_id",
					req: makeJuristicRequest({ taxId: "0215568005093", phoneNo: "0890000001", email: "other1@example.com", lineId: "other.1" }),
					expectedMessage: "An active owner with this tax_id already exists.",
				},
				{
					label: "phone_no",
					req: makeJuristicRequest({ taxId: "0215568005099", phoneNo: "0870957124", email: "other2@example.com", lineId: "other.2" }),
					expectedMessage: "An active owner with this phone_no already exists.",
				},
				{
					label: "email",
					req: makeJuristicRequest({ taxId: "0215568005098", phoneNo: "0890000003", email: "admin@siampet.co.th", lineId: "other.3" }),
					expectedMessage: "An active owner with this email already exists.",
				},
				{
					label: "line_id",
					req: makeJuristicRequest({ taxId: "0215568005097", phoneNo: "0890000004", email: "other4@example.com", lineId: "siampet.line" }),
					expectedMessage: "An active owner with this line_id already exists.",
				},
			] as const

			for (const c of cases) {
				const conflictRes = await service.execute(makeCtx(), c.req)
				expect(conflictRes.isErr()).toBe(true)
				if (conflictRes.isErr()) {
					expect(conflictRes.error).toBeInstanceOf(ConflictError)
					expect(conflictRes.error.message).toBe(c.expectedMessage)
				}
			}

			// Verify sequence rolled back on all 4 conflicts: next valid registration gets 0002, not 0006
			const nextValid = await service.execute(
				makeCtx(),
				makeJuristicRequest({
					taxId: "0215568005096",
					phoneNo: "0890000005",
					email: "next@example.com",
					lineId: "next.line",
				})
			)
			expect(nextValid.isOk()).toBe(true)
			if (nextValid.isOk()) {
				const row = await pg.db.selectFrom("owners").select(["code"]).where("id", "=", String(nextValid.value.id)).executeTakeFirst()
				expect(row?.code).toBe("OWN-202611-AB0002")
			}
		})
	})

	describe("Exception cases", () => {
		test("rolls back sequence, owner, address, and consent rows when transaction returns err after writes", async () => {
			const uow = new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(pg.db, (tx) => ({
				owners: new PgOwnerRepository(tx),
				sequences: new PgRunningNumberSequenceRepository(tx),
			}))

			const res = await uow.run(async (repos) => {
				const seq = await repos.sequences.nextNumber(makeCtx(), "OWN", "2026-11-01")
				if (seq.isErr()) {
					return err(seq.error)
				}
				return err(new UnexpectedError("simulated failure", new Error("boom")))
			})

			expect(res.isErr()).toBe(true)
			const seqRows = await pg.db.selectFrom("running_number_sequences").selectAll().execute()
			expect(seqRows).toHaveLength(0)
		})

		test("maps uniq_owners_code_live 23505 violation to UnexpectedError and rolls back sequence", async () => {
			await pg.db
				.insertInto("owners")
				.values({
					code: "OWN-202611-AB0001",
					type: "JURISTIC",
					prefix: "COMMERCIAL",
					first_name: "Preexisting Owner",
					last_name: null,
					tax_id: "0215568005090",
					tax_id_hash: null,
					date_of_birth: null,
					gender: null,
					phone_no: "0819999999",
					email: null,
					line_id: null,
					acquisition_channel: "WALK_IN",
				})
				.execute()

			const service = createService("2026-11-28T10:00:00.000Z")
			const res = await service.execute(makeCtx(), makeJuristicRequest({}))

			expect(res.isErr()).toBe(true)
			if (res.isErr()) {
				expect(res.error).toBeInstanceOf(UnexpectedError)
			}
			const seqRows = await pg.db.selectFrom("running_number_sequences").selectAll().execute()
			expect(seqRows).toHaveLength(0)
		})

		test("chk_owner_consents_type rejects deprecated consent types MARKETING, MEDIA, and RESEARCH", async () => {
			const service = createService("2026-11-28T10:00:00.000Z")
			const created = await service.execute(makeCtx(), makeJuristicRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			for (const deprecatedType of ["MARKETING", "MEDIA", "RESEARCH"]) {
				let threw = false
				try {
					await pg.db
						.insertInto("owner_consents")
						.values({
							owner_id: created.value.id,
							type: deprecatedType,
							is_granted: true,
						})
						.execute()
				} catch {
					threw = true
				}
				expect(threw).toBe(true)
			}
		})
	})
})

describe("PgOwnerRepository.softDeleteActive (Postgres integration)", () => {
	function createUow() {
		return new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(pg.db, (tx) => ({
			owners: new PgOwnerRepository(tx),
			sequences: new PgRunningNumberSequenceRepository(tx),
		}))
	}

	describe("Happy cases", () => {
		test("soft-deletes active INDIVIDUAL and JURISTIC owners and active addresses with matching NOW() while leaving owner_consents untouched", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const individualRes = await registerService.execute(
				makeCtx(),
				makeIndividualRequest({
					addresses: {
						residential: {
							isDefault: false,
							addressLine: "88/12 Res",
							subdistrict: "Sub1",
							district: "Dist1",
							province: "Prov1",
							postalCode: "10110",
						},
						billing: {
							isDefault: true,
							addressLine: "99/99 Bill",
							subdistrict: "Sub2",
							district: "Dist2",
							province: "Prov2",
							postalCode: "10200",
						},
					},
				})
			)
			const juristicRes = await registerService.execute(makeCtx(), makeJuristicRequest({}))
			expect(individualRes.isOk()).toBe(true)
			expect(juristicRes.isOk()).toBe(true)
			if (individualRes.isErr() || juristicRes.isErr()) {
				return
			}

			const individualId = individualRes.value.id
			const juristicId = juristicRes.value.id
			const consentsBefore = await pg.db
				.selectFrom("owner_consents")
				.selectAll()
				.where("owner_id", "in", [String(individualId), String(juristicId)])
				.orderBy("id", "asc")
				.execute()

			const uow = createUow()
			const delInd = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), individualId))
			const delJur = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), juristicId))

			expect(delInd.isOk() && delInd.value).toBe(true)
			expect(delJur.isOk() && delJur.value).toBe(true)

			for (const ownerId of [individualId, juristicId]) {
				const ownerRow = await pg.db.selectFrom("owners").select(["deleted_at", "updated_at"]).where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				expect(ownerRow.deleted_at).toBeInstanceOf(Date)
				const deletedAt = ownerRow.deleted_at
				if (deletedAt === null) {
					throw new Error("Expected owners.deleted_at to be set")
				}
				expect(ownerRow.updated_at.getTime()).toBe(deletedAt.getTime())

				const addrRows = await pg.db.selectFrom("owner_addresses").select(["is_default", "deleted_at", "updated_at"]).where("owner_id", "=", String(ownerId)).execute()
				expect(addrRows.length).toBeGreaterThanOrEqual(1)
				for (const addr of addrRows) {
					expect(addr.is_default).toBe(false)
					expect(addr.deleted_at?.getTime()).toBe(deletedAt.getTime())
					expect(addr.updated_at.getTime()).toBe(deletedAt.getTime())
				}
			}

			const consentsAfter = await pg.db
				.selectFrom("owner_consents")
				.selectAll()
				.where("owner_id", "in", [String(individualId), String(juristicId)])
				.orderBy("id", "asc")
				.execute()
			expect(consentsAfter).toEqual(consentsBefore)
		})

		test("preserves original timestamps on previously soft-deleted addresses and handles owners with zero active addresses", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const firstRes = await registerService.execute(
				makeCtx(),
				makeJuristicRequest({
					addresses: {
						residential: {
							isDefault: false,
							addressLine: "1/1 Res",
							subdistrict: "Sub1",
							district: "Dist1",
							province: "Prov1",
							postalCode: "10110",
						},
						billing: {
							isDefault: true,
							addressLine: "2/2 Bill",
							subdistrict: "Sub2",
							district: "Dist2",
							province: "Prov2",
							postalCode: "10200",
						},
					},
				})
			)
			const zeroAddrOwnerRes = await registerService.execute(
				makeCtx(),
				makeJuristicRequest({
					taxId: "0215568005099",
					phoneNo: "0870957199",
					email: "zero@siampet.co.th",
					lineId: "zero.line",
				})
			)
			expect(firstRes.isOk()).toBe(true)
			expect(zeroAddrOwnerRes.isOk()).toBe(true)
			if (firstRes.isErr() || zeroAddrOwnerRes.isErr()) {
				return
			}

			const historicalTs = new Date("2025-01-01T00:00:00.000Z")
			await pg.db
				.updateTable("owner_addresses")
				.set({ deleted_at: historicalTs, updated_at: historicalTs })
				.where("owner_id", "=", String(firstRes.value.id))
				.where("type", "=", "RESIDENTIAL")
				.execute()

			await pg.db
				.updateTable("owner_addresses")
				.set({ is_default: false, deleted_at: historicalTs, updated_at: historicalTs })
				.where("owner_id", "=", String(zeroAddrOwnerRes.value.id))
				.execute()

			const uow = createUow()
			const delFirst = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), firstRes.value.id))
			const delZero = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), zeroAddrOwnerRes.value.id))

			expect(delFirst.isOk() && delFirst.value).toBe(true)
			expect(delZero.isOk() && delZero.value).toBe(true)

			const oldResAddr = await pg.db
				.selectFrom("owner_addresses")
				.select(["deleted_at", "updated_at"])
				.where("owner_id", "=", String(firstRes.value.id))
				.where("type", "=", "RESIDENTIAL")
				.executeTakeFirstOrThrow()
			expect(oldResAddr.deleted_at?.getTime()).toBe(historicalTs.getTime())
			expect(oldResAddr.updated_at.getTime()).toBe(historicalTs.getTime())

			const activeBillAddr = await pg.db
				.selectFrom("owner_addresses")
				.select(["is_default", "deleted_at", "updated_at"])
				.where("owner_id", "=", String(firstRes.value.id))
				.where("type", "=", "BILLING")
				.executeTakeFirstOrThrow()
			expect(activeBillAddr.is_default).toBe(false)
			expect(activeBillAddr.deleted_at?.getTime()).toBeGreaterThan(historicalTs.getTime())
		})

		test("returns false idempotently for unknown ID or already soft-deleted owner without overwriting existing timestamps", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const created = await registerService.execute(makeCtx(), makeJuristicRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			const uow = createUow()
			const firstDelete = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))
			expect(firstDelete.isOk() && firstDelete.value).toBe(true)

			const ownerAfterFirst = await pg.db.selectFrom("owners").select(["deleted_at", "updated_at"]).where("id", "=", String(created.value.id)).executeTakeFirstOrThrow()

			const secondDelete = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))
			const unknownDelete = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), 999999))

			expect(secondDelete.isOk() && secondDelete.value === false).toBe(true)
			expect(unknownDelete.isOk() && unknownDelete.value === false).toBe(true)

			const ownerAfterSecond = await pg.db.selectFrom("owners").select(["deleted_at", "updated_at"]).where("id", "=", String(created.value.id)).executeTakeFirstOrThrow()
			expect(ownerAfterSecond.deleted_at?.getTime()).toBe(ownerAfterFirst.deleted_at?.getTime())
			expect(ownerAfterSecond.updated_at.getTime()).toBe(ownerAfterFirst.updated_at.getTime())
		})

		test("serializes concurrent soft-deletes via FOR UPDATE so only the first deletes and the second is an idempotent no-op", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const created = await registerService.execute(makeCtx(), makeJuristicRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			const uow = createUow()
			let resolveLocked!: () => void
			const lockedPromise = new Promise<void>((resolve) => {
				resolveLocked = resolve
			})
			let releaseCommit!: () => void
			const releaseCommitPromise = new Promise<void>((resolve) => {
				releaseCommit = resolve
			})

			const tx1Promise = uow.run(async (repos) => {
				const res = await repos.owners.softDeleteActive(makeCtx(), created.value.id)
				resolveLocked()
				await releaseCommitPromise
				return res
			})

			await lockedPromise
			const tx2Promise = uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))

			await new Promise((resolve) => setTimeout(resolve, 50))
			releaseCommit()

			const [tx1Res, tx2Res] = await Promise.all([tx1Promise, tx2Promise])
			expect(tx1Res.isOk() && tx1Res.value).toBe(true)
			expect(tx2Res.isOk() && tx2Res.value === false).toBe(true)
		})

		test("hides soft-deleted owner from read queries and frees tax_id, phone_no, email, and line_id for re-registration", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const readRepo = new PgOwnerReadRepository(pg.db)
			const uow = createUow()

			const firstIndividual = await registerService.execute(makeCtx(), makeIndividualRequest({}))
			const firstJuristic = await registerService.execute(makeCtx(), makeJuristicRequest({}))
			expect(firstIndividual.isOk()).toBe(true)
			expect(firstJuristic.isOk()).toBe(true)
			if (firstIndividual.isErr() || firstJuristic.isErr()) {
				return
			}

			const delInd = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), firstIndividual.value.id))
			const delJur = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), firstJuristic.value.id))
			expect(delInd.isOk() && delInd.value).toBe(true)
			expect(delJur.isOk() && delJur.value).toBe(true)

			const byIdInd = await readRepo.findActiveById(makeCtx(), firstIndividual.value.id)
			const byIdJur = await readRepo.findActiveById(makeCtx(), firstJuristic.value.id)
			expect(byIdInd.isOk() && byIdInd.value === null).toBe(true)
			expect(byIdJur.isOk() && byIdJur.value === null).toBe(true)

			const listed = await readRepo.listActive(makeCtx(), {
				page: 1,
				limit: 20,
				search: null,
				taxIdSearch: null,
				type: null,
				acquisitionChannel: null,
				createdFrom: null,
				createdTo: null,
				sort: "created_at:desc",
			})
			expect(listed.isOk() && listed.value.totalItems === 0 && listed.value.items.length === 0).toBe(true)

			const reRegInd = await registerService.execute(makeCtx(), makeIndividualRequest({}))
			const reRegJur = await registerService.execute(makeCtx(), makeJuristicRequest({}))
			expect(reRegInd.isOk()).toBe(true)
			expect(reRegJur.isOk()).toBe(true)
			if (reRegInd.isOk() && reRegJur.isOk()) {
				expect(reRegInd.value.id).not.toBe(firstIndividual.value.id)
				expect(reRegJur.value.id).not.toBe(firstJuristic.value.id)
			}
		})

		test("unblocks soft-delete when all linked pets are soft-deleted", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const created = await registerService.execute(makeCtx(), makeIndividualRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			const species = await pg.db.insertInto("pet_species").values({ code: "DOG_SOFTDEL", group: "CANINE" }).returning("id").executeTakeFirstOrThrow()
			await pg.db
				.insertInto("pets")
				.values({
					code: "P-2026-0001-AA",
					owner_id: String(created.value.id),
					name: "Milo",
					species_id: species.id,
					temperament: "DOCILE",
					status: "ACTIVE",
					deleted_at: new Date("2026-11-29T10:00:00.000Z"),
				})
				.execute()

			const uow = createUow()
			const res = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))

			expect(res.isOk() && res.value === true).toBe(true)

			const ownerRow = await pg.db.selectFrom("owners").select(["deleted_at"]).where("id", "=", String(created.value.id)).executeTakeFirstOrThrow()
			expect(ownerRow.deleted_at).not.toBeNull()
		})
	})

	describe("Unhappy cases", () => {
		test("rejects with ConflictError and leaves owner, addresses, and consents untouched when an active pet exists", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const created = await registerService.execute(makeCtx(), makeIndividualRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			const species = await pg.db.insertInto("pet_species").values({ code: "DOG_ACTIVE", group: "CANINE" }).returning("id").executeTakeFirstOrThrow()
			await pg.db
				.insertInto("pets")
				.values({
					code: "P-2026-0002-AA",
					owner_id: String(created.value.id),
					name: "Buddy",
					species_id: species.id,
					temperament: "DOCILE",
					status: "ACTIVE",
				})
				.execute()

			const uow = createUow()
			const res = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))

			expect(res.isErr()).toBe(true)
			if (res.isErr()) {
				expect(res.error).toBeInstanceOf(ConflictError)
				expect(res.error.message).toBe("Cannot delete owner with active pets.")
			}

			const ownerRow = await pg.db.selectFrom("owners").select(["deleted_at"]).where("id", "=", String(created.value.id)).executeTakeFirstOrThrow()
			expect(ownerRow.deleted_at).toBeNull()

			const addrRows = await pg.db.selectFrom("owner_addresses").select(["is_default", "deleted_at"]).where("owner_id", "=", String(created.value.id)).execute()
			expect(addrRows).toHaveLength(1)
			expect(addrRows[0]?.is_default).toBe(true)
			expect(addrRows[0]?.deleted_at).toBeNull()

			const consentRows = await pg.db.selectFrom("owner_consents").select(["type", "is_granted"]).where("owner_id", "=", String(created.value.id)).execute()
			expect(consentRows).toHaveLength(2)
		})

		test("rejects with ConflictError when a DECEASED non-deleted pet still exists", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const created = await registerService.execute(makeCtx(), makeIndividualRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			const species = await pg.db.insertInto("pet_species").values({ code: "CAT_DECEASED", group: "FELINE" }).returning("id").executeTakeFirstOrThrow()
			await pg.db
				.insertInto("pets")
				.values({
					code: "P-2026-0003-AA",
					owner_id: String(created.value.id),
					name: "Luna",
					species_id: species.id,
					temperament: "DOCILE",
					status: "DECEASED",
				})
				.execute()

			const uow = createUow()
			const res = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))

			expect(res.isErr()).toBe(true)
			if (res.isErr()) {
				expect(res.error).toBeInstanceOf(ConflictError)
				expect(res.error.message).toBe("Cannot delete owner with active pets.")
			}

			const ownerRow = await pg.db.selectFrom("owners").select(["deleted_at"]).where("id", "=", String(created.value.id)).executeTakeFirstOrThrow()
			expect(ownerRow.deleted_at).toBeNull()
		})

		test("serializes against concurrent pet write holding FOR KEY SHARE on owners and rejects with ConflictError", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const created = await registerService.execute(makeCtx(), makeIndividualRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			const species = await pg.db.insertInto("pet_species").values({ code: "DOG_CONC", group: "CANINE" }).returning("id").executeTakeFirstOrThrow()
			const ownerIdText = String(created.value.id)

			let markLocked!: () => void
			const locked = new Promise<void>((resolve) => {
				markLocked = resolve
			})
			let releasePetTx!: () => void
			const canCommitPetTx = new Promise<void>((resolve) => {
				releasePetTx = resolve
			})

			const petWriteTx = pg.db.transaction().execute(async (tx) => {
				await tx.selectFrom("owners").select("id").where("id", "=", ownerIdText).where("deleted_at", "is", null).forKeyShare().executeTakeFirstOrThrow()
				markLocked()
				await canCommitPetTx
				await tx
					.insertInto("pets")
					.values({
						code: "P-2026-0004-AA",
						owner_id: ownerIdText,
						name: "Rocky",
						species_id: species.id,
						temperament: "DOCILE",
						status: "ACTIVE",
					})
					.execute()
			})

			await locked

			const uow = createUow()
			const deletePromise = uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))

			await new Promise((resolve) => setTimeout(resolve, 100))
			releasePetTx()

			const [, deleteResult] = await Promise.all([petWriteTx, deletePromise])

			expect(deleteResult.isErr()).toBe(true)
			if (deleteResult.isErr()) {
				expect(deleteResult.error).toBeInstanceOf(ConflictError)
				expect(deleteResult.error.message).toBe("Cannot delete owner with active pets.")
			}

			const ownerRow = await pg.db.selectFrom("owners").select(["deleted_at"]).where("id", "=", ownerIdText).executeTakeFirstOrThrow()
			expect(ownerRow.deleted_at).toBeNull()
		})
	})

	describe("Exception cases", () => {
		test("rolls back owner_addresses soft-delete atomically when owners update raises a DB error", async () => {
			const registerService = createService("2026-11-28T10:00:00.000Z")
			const created = await registerService.execute(makeCtx(), makeJuristicRequest({}))
			expect(created.isOk()).toBe(true)
			if (created.isErr()) {
				return
			}

			await sql`
				CREATE OR REPLACE FUNCTION fail_owners_update() RETURNS trigger AS $$
				BEGIN
					RAISE EXCEPTION 'simulated owners update failure';
				END;
				$$ LANGUAGE plpgsql;
			`.execute(pg.db)
			await sql`CREATE TRIGGER trg_fail_owners_update BEFORE UPDATE ON owners FOR EACH ROW EXECUTE FUNCTION fail_owners_update();`.execute(pg.db)

			try {
				const uow = createUow()
				const res = await uow.run(async (repos) => repos.owners.softDeleteActive(makeCtx(), created.value.id))

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(UnexpectedError)
				}

				const ownerRow = await pg.db.selectFrom("owners").select(["deleted_at"]).where("id", "=", String(created.value.id)).executeTakeFirstOrThrow()
				expect(ownerRow.deleted_at).toBeNull()

				const addrRows = await pg.db.selectFrom("owner_addresses").select(["is_default", "deleted_at"]).where("owner_id", "=", String(created.value.id)).execute()
				expect(addrRows).toHaveLength(1)
				expect(addrRows[0]?.is_default).toBe(true)
				expect(addrRows[0]?.deleted_at).toBeNull()
			} finally {
				await sql`DROP TRIGGER IF EXISTS trg_fail_owners_update ON owners;`.execute(pg.db)
				await sql`DROP FUNCTION IF EXISTS fail_owners_update();`.execute(pg.db)
			}
		})
	})

	describe("owners table CHECK constraints", () => {
		describe("Happy cases", () => {
			test("allows multiple INDIVIDUAL rows with NULL tax_id and NULL tax_id_hash", async () => {
				await pg.db
					.insertInto("owners")
					.values([
						{
							code: "OWN-202612-EM0001",
							type: "INDIVIDUAL",
							prefix: "MR",
							first_name: "สมชาย",
							last_name: null,
							tax_id: null,
							tax_id_hash: null,
							date_of_birth: null,
							gender: null,
							phone_no: "0811110001",
							email: null,
							line_id: null,
							acquisition_channel: "WALK_IN",
						},
						{
							code: "OWN-202612-EM0002",
							type: "INDIVIDUAL",
							prefix: "MS",
							first_name: "สมหญิง",
							last_name: null,
							tax_id: null,
							tax_id_hash: null,
							date_of_birth: null,
							gender: null,
							phone_no: "0811110002",
							email: null,
							line_id: null,
							acquisition_channel: "WALK_IN",
						},
					])
					.execute()

				const rows = await pg.db.selectFrom("owners").select(["code", "tax_id", "tax_id_hash"]).orderBy("code", "asc").execute()
				expect(rows).toEqual([
					{ code: "OWN-202612-EM0001", tax_id: null, tax_id_hash: null },
					{ code: "OWN-202612-EM0002", tax_id: null, tax_id_hash: null },
				])
			})
		})

		describe("Unhappy cases", () => {
			test("rejects mismatched INDIVIDUAL tax_id/tax_id_hash pair and NULL JURISTIC tax_id with 23514", async () => {
				let err1Code: string | undefined
				try {
					await pg.db
						.insertInto("owners")
						.values({
							code: "OWN-202612-CHK001",
							type: "INDIVIDUAL",
							prefix: "MR",
							first_name: "สมชาย",
							tax_id: "v1:enc",
							tax_id_hash: null,
							phone_no: "0811110003",
							acquisition_channel: "WALK_IN",
						})
						.execute()
				} catch (e) {
					err1Code = (e as { code?: string }).code
				}
				expect(err1Code).toBe("23514")

				let err2Code: string | undefined
				try {
					await pg.db
						.insertInto("owners")
						.values({
							code: "OWN-202612-CHK002",
							type: "INDIVIDUAL",
							prefix: "MR",
							first_name: "สมชาย",
							tax_id: null,
							tax_id_hash: "ab".repeat(32),
							phone_no: "0811110004",
							acquisition_channel: "WALK_IN",
						})
						.execute()
				} catch (e) {
					err2Code = (e as { code?: string }).code
				}
				expect(err2Code).toBe("23514")

				let err3Code: string | undefined
				try {
					await pg.db
						.insertInto("owners")
						.values({
							code: "OWN-202612-CHK003",
							type: "JURISTIC",
							prefix: "COMMERCIAL",
							first_name: "บริษัท ทดสอบ จำกัด",
							tax_id: null,
							tax_id_hash: null,
							phone_no: "0811110005",
							acquisition_channel: "WALK_IN",
						})
						.execute()
				} catch (e) {
					err3Code = (e as { code?: string }).code
				}
				expect(err3Code).toBe("23514")
			})
		})
	})
})
