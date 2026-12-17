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
import type { OwnerListFilter } from "src/module/owner/use-case/query/owner-read.repo"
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

function makeFilter(overrides?: Partial<OwnerListFilter>): OwnerListFilter {
	return {
		page: 1,
		limit: 20,
		search: null,
		taxIdSearch: null,
		type: null,
		acquisitionChannel: null,
		createdFrom: null,
		createdTo: null,
		sort: "created_at:desc",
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
			billing: null,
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
	await sql`TRUNCATE TABLE pets, pet_breeds, pet_species, owner_consents, owner_addresses, owners, running_number_sequences RESTART IDENTITY CASCADE`.execute(pg.db)
})

describe("PgOwnerReadRepository.listActive (Postgres integration)", () => {
	describe("Happy cases", () => {
		test("runs on read-only session, sorts by created_at + matching id tie-breaker, joins default address, resolves batch consents, and excludes soft-deleted", async () => {
			const roFlag = await sql<{ default_transaction_read_only: string }>`SHOW default_transaction_read_only`.execute(roDb)
			expect(roFlag.rows[0]?.default_transaction_read_only).toBe("on")

			const reg = createRegisterService("2026-11-28T10:00:00.000Z")
			const id1 = (
				await reg.execute(
					makeCtx(),
					makeIndividualRequest({
						firstName: "FirstOwner",
						phoneNo: "0810000001",
						email: "o1@example.com",
						lineId: "l1",
						taxId: "1111111111111",
						addresses: {
							residential: {
								isDefault: false,
								addressLine: "Res 1",
								subdistrict: "Sub1",
								district: "Dist1",
								province: "Prov1",
								postalCode: "10110",
							},
							billing: {
								isDefault: true,
								addressLine: "Bill 1",
								subdistrict: "SubB",
								district: "DistB",
								province: "ProvB",
								postalCode: "10200",
							},
						},
					})
				)
			)._unsafeUnwrap().id

			const id2 = (
				await reg.execute(
					makeCtx(),
					makeJuristicRequest({
						firstName: "SecondOwner",
						phoneNo: "0810000002",
						email: "o2@example.com",
						lineId: "l2",
						taxId: "0215568005093",
					})
				)
			)._unsafeUnwrap().id

			const idSoftDeleted = (
				await reg.execute(
					makeCtx(),
					makeJuristicRequest({
						firstName: "DeletedOwner",
						phoneNo: "0810000003",
						email: "o3@example.com",
						lineId: "l3",
						taxId: "0215568005094",
					})
				)
			)._unsafeUnwrap().id

			// Force identical created_at on id1 and id2 to verify id tie-breaker in both directions
			const sameTs = "2026-11-28T10:00:00.000Z"
			await pg.db
				.updateTable("owners")
				.set({ created_at: sameTs })
				.where("id", "in", [String(id1), String(id2)])
				.execute()
			await pg.db.updateTable("owners").set({ deleted_at: sql`NOW()` }).where("id", "=", String(idSoftDeleted)).execute()

			// Append newer consent for id2 + remove APPOINTMENT row on id1 to verify defaults
			const tFuture = new Date(Date.now() + 60_000).toISOString()
			await pg.db
				.insertInto("owner_consents")
				.values([
					{ owner_id: id2, type: "APPOINTMENT", is_granted: false, consented_at: tFuture },
					{ owner_id: id2, type: "APPOINTMENT", is_granted: true, consented_at: tFuture },
				])
				.execute()
			await pg.db.deleteFrom("owner_consents").where("owner_id", "=", String(id1)).where("type", "=", "APPOINTMENT").execute()

			const repo = new PgOwnerReadRepository(roDb)

			const descRes = await repo.listActive(makeCtx(), makeFilter({ sort: "created_at:desc" }))
			expect(descRes.isOk()).toBe(true)
			const descPage = descRes._unsafeUnwrap()
			expect(descPage.totalItems).toBe(2)
			expect(descPage.items.map((item) => item.id)).toEqual([id2, id1])
			expect(descPage.items[0]?.consents).toEqual({ privacyPolicy: true, appointment: true })
			expect(descPage.items[1]?.consents).toEqual({ privacyPolicy: true, appointment: false })
			expect(descPage.items[1]?.address).toEqual({
				id: expect.any(Number),
				addressLine: "Bill 1",
				subdistrict: "SubB",
				district: "DistB",
				province: "ProvB",
				postalCode: "10200",
			})

			const ascRes = await repo.listActive(makeCtx(), makeFilter({ sort: "created_at:asc" }))
			expect(ascRes._unsafeUnwrap().items.map((item) => item.id)).toEqual([id1, id2])

			// Multi-page pagination (limit = 1)
			const page1Res = await repo.listActive(makeCtx(), makeFilter({ page: 1, limit: 1, sort: "created_at:desc" }))
			expect(page1Res._unsafeUnwrap().items.map((item) => item.id)).toEqual([id2])
			const page2Res = await repo.listActive(makeCtx(), makeFilter({ page: 2, limit: 1, sort: "created_at:desc" }))
			expect(page2Res._unsafeUnwrap().items.map((item) => item.id)).toEqual([id1])

			// Soft-deleting id1's default billing address resolves address to null
			await pg.db
				.updateTable("owner_addresses")
				.set({ deleted_at: sql`NOW()`, is_default: false })
				.where("owner_id", "=", String(id1))
				.where("type", "=", "BILLING")
				.execute()
			const afterAddrDelRes = await repo.listActive(makeCtx(), makeFilter({ type: "INDIVIDUAL" }))
			expect(afterAddrDelRes._unsafeUnwrap().items[0]?.address).toBeNull()

			// Page beyond totalItems short-circuits items to [] while preserving totalItems
			const beyondRes = await repo.listActive(makeCtx(), makeFilter({ page: 5, limit: 10 }))
			expect(beyondRes._unsafeUnwrap()).toEqual({ totalItems: 2, items: [] })
		})

		test("finds incomplete emergency INDIVIDUAL owner by code, first_name, and phone_no with taxId null, address null, consents false/false, and accurate petCount, while skipping 13-digit taxId search", async () => {
			const inserted = await pg.db
				.insertInto("owners")
				.values({
					code: "OWN-202612-EM9999",
					type: "INDIVIDUAL",
					prefix: "MS",
					first_name: "สายใจ",
					last_name: null,
					tax_id: null,
					tax_id_hash: null,
					date_of_birth: null,
					gender: null,
					phone_no: "0899998888",
					email: null,
					line_id: null,
					acquisition_channel: "WALK_IN",
				})
				.returning("id")
				.executeTakeFirstOrThrow()
			const emergencyOwnerId = Number(inserted.id)

			const speciesRow = await pg.db.insertInto("pet_species").values({ code: "DOG", group: "CANINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()
			await pg.db
				.insertInto("pets")
				.values({
					owner_id: emergencyOwnerId,
					code: "PET-202612-EM0001",
					name: "โบ้",
					species_id: Number(speciesRow.id),
					sex: "UNKNOWN",
					reproductive_status: "UNKNOWN",
					temperament: "DOCILE",
					status: "ACTIVE",
					is_estimated_date_of_birth: false,
				})
				.execute()

			const repo = new PgOwnerReadRepository(roDb)
			for (const term of ["OWN-202612-EM9999", "สายใจ", "0899998888"]) {
				const found = await repo.listActive(makeCtx(), makeFilter({ search: term }))
				const page = found._unsafeUnwrap()
				expect(page.totalItems).toBe(1)
				expect(page.items[0]).toMatchObject({
					id: emergencyOwnerId,
					type: "INDIVIDUAL",
					lastName: null,
					taxId: null,
					address: null,
					consents: { privacyPolicy: false, appointment: false },
					petCount: 1,
				})
			}

			const taxHash = cipher.hash("1234567890123")._unsafeUnwrap()
			const byTaxId = await repo.listActive(
				makeCtx(),
				makeFilter({
					search: "1234567890123",
					taxIdSearch: { plain: "1234567890123", hash: taxHash },
				})
			)
			expect(byTaxId._unsafeUnwrap().totalItems).toBe(0)
		})

		test("filters by type, acquisitionChannel, createdFrom/createdTo, partial ILIKE with escaped wildcards, and 13-digit INDIVIDUAL + JURISTIC tax_id", async () => {
			const regEarly = createRegisterService("2026-11-01T00:00:00.000Z")
			const idInd = (
				await regEarly.execute(
					makeCtx(),
					makeIndividualRequest({
						firstName: "100%_Alpha",
						phoneNo: "0891112222",
						email: "ind@example.com",
						lineId: "ind_line",
						taxId: "1234567890123",
						acquisitionChannel: "WALK_IN",
					})
				)
			)._unsafeUnwrap().id

			const regLate = createRegisterService("2026-11-15T12:00:00.000Z")
			const idJur = (
				await regLate.execute(
					makeCtx(),
					makeJuristicRequest({
						firstName: "Beta Corp",
						phoneNo: "0893334444",
						email: "jur@example.com",
						lineId: "jur_line",
						taxId: "0215568005093",
						acquisitionChannel: "REFERRAL",
					})
				)
			)._unsafeUnwrap().id

			await pg.db.updateTable("owners").set({ created_at: "2026-11-01T00:00:00.000Z" }).where("id", "=", String(idInd)).execute()
			await pg.db.updateTable("owners").set({ created_at: "2026-11-15T12:00:00.000Z" }).where("id", "=", String(idJur)).execute()

			const repo = new PgOwnerReadRepository(roDb)

			// Escaped ILIKE wildcard search: "100%_" should match "100%_Alpha" and NOT "Beta Corp"
			const wildcardRes = await repo.listActive(makeCtx(), makeFilter({ search: "100%_" }))
			expect(wildcardRes._unsafeUnwrap().items.map((i) => i.id)).toEqual([idInd])

			// Case-insensitive search on first_name, code, and phone_no
			const betaRes = await repo.listActive(makeCtx(), makeFilter({ search: "beta" }))
			expect(betaRes._unsafeUnwrap().items.map((i) => i.id)).toEqual([idJur])

			const codeRes = await repo.listActive(makeCtx(), makeFilter({ search: "ab0002" }))
			expect(codeRes._unsafeUnwrap().items.map((i) => i.id)).toEqual([idJur])

			const phoneRes = await repo.listActive(makeCtx(), makeFilter({ search: "3334444" }))
			expect(phoneRes._unsafeUnwrap().items.map((i) => i.id)).toEqual([idJur])

			// 13-digit exact search matches INDIVIDUAL via tax_id_hash
			const indTaxHash = cipher.hash("1234567890123")._unsafeUnwrap()
			const indTaxRes = await repo.listActive(makeCtx(), makeFilter({ search: "1234567890123", taxIdSearch: { plain: "1234567890123", hash: indTaxHash } }))
			expect(indTaxRes._unsafeUnwrap().items.map((i) => i.id)).toEqual([idInd])

			// 13-digit exact search matches JURISTIC via plaintext tax_id
			const jurTaxHash = cipher.hash("0215568005093")._unsafeUnwrap()
			const jurTaxRes = await repo.listActive(makeCtx(), makeFilter({ search: "0215568005093", taxIdSearch: { plain: "0215568005093", hash: jurTaxHash } }))
			expect(jurTaxRes._unsafeUnwrap().items.map((i) => i.id)).toEqual([idJur])

			// Filter combination: type + acquisitionChannel + inclusive date bounds
			const filteredRes = await repo.listActive(
				makeCtx(),
				makeFilter({
					type: "JURISTIC",
					acquisitionChannel: "REFERRAL",
					createdFrom: new Date("2026-11-15T12:00:00.000Z"),
					createdTo: new Date("2026-11-15T12:00:00.000Z"),
				})
			)
			expect(filteredRes._unsafeUnwrap().items.map((i) => i.id)).toEqual([idJur])
		})

		test("lists and searches legacy OWN-YYYYMMDD-NNNN owner codes", async () => {
			await pg.db
				.insertInto("owners")
				.values({
					code: "OWN-20250115-0099",
					type: "JURISTIC",
					prefix: "COMMERCIAL",
					first_name: "Legacy Owner Co.",
					last_name: null,
					tax_id: "0105542073726",
					tax_id_hash: null,
					date_of_birth: null,
					gender: null,
					phone_no: "0812345678",
					email: null,
					line_id: null,
					acquisition_channel: "WALK_IN",
				})
				.execute()

			const repo = new PgOwnerReadRepository(roDb)
			const res = await repo.listActive(makeCtx(), makeFilter({ search: "OWN-20250115" }))
			expect(res.isOk()).toBe(true)
			expect(res._unsafeUnwrap().items.map((i) => i.ownerCode)).toEqual(["OWN-20250115-0099"])
		})

		test("computes petCount for active and zero-pet owners across all pet statuses while excluding soft-deleted pets", async () => {
			const reg = createRegisterService("2026-11-28T10:00:00.000Z")
			const individualId = (
				await reg.execute(
					makeCtx(),
					makeIndividualRequest({
						firstName: "MultiPetOwner",
						phoneNo: "0811111111",
						email: "multi@example.com",
						lineId: "multi.line",
						taxId: "1111111111111",
					})
				)
			)._unsafeUnwrap().id

			const juristicId = (
				await reg.execute(
					makeCtx(),
					makeJuristicRequest({
						firstName: "ZeroPetOrg",
						phoneNo: "0822222222",
						email: "zero@example.com",
						lineId: "zero.line",
						taxId: "0215568005093",
					})
				)
			)._unsafeUnwrap().id

			const species = await pg.db.insertInto("pet_species").values({ code: "DOG", group: "CANINE", is_custom: false }).returning("id").executeTakeFirstOrThrow()

			await pg.db
				.insertInto("pets")
				.values([
					{ code: "PET-202611-AA0001", owner_id: String(individualId), name: "ActivePet", species_id: species.id, temperament: "DOCILE", status: "ACTIVE" },
					{ code: "PET-202611-AA0002", owner_id: String(individualId), name: "DeceasedPet", species_id: species.id, temperament: "DOCILE", status: "DECEASED" },
					{ code: "PET-202611-AA0003", owner_id: String(individualId), name: "TransferredPet", species_id: species.id, temperament: "DOCILE", status: "TRANSFERRED" },
					{
						code: "PET-202611-AA0004",
						owner_id: String(individualId),
						name: "DeletedPet",
						species_id: species.id,
						temperament: "DOCILE",
						status: "ACTIVE",
						deleted_at: new Date("2026-11-29T00:00:00.000Z"),
					},
				])
				.execute()

			const repo = new PgOwnerReadRepository(roDb)
			const res = await repo.listActive(makeCtx(), makeFilter({ sort: "created_at:asc" }))
			expect(res.isOk()).toBe(true)

			const byId = new Map(res._unsafeUnwrap().items.map((item) => [item.id, item.petCount]))
			expect(byId.get(individualId)).toBe(3)
			expect(byId.get(juristicId)).toBe(0)
		})
	})

	describe("Unhappy cases", () => {
		test("returns totalItems=0 and empty items when table is empty or no rows match", async () => {
			const repo = new PgOwnerReadRepository(roDb)
			const emptyRes = await repo.listActive(makeCtx(), makeFilter())
			expect(emptyRes.isOk()).toBe(true)
			expect(emptyRes._unsafeUnwrap()).toEqual({ totalItems: 0, items: [] })
		})
	})

	describe("Exception cases", () => {
		test("returns RequestAbortedError when RequestContext.signal is aborted", async () => {
			const controller = new AbortController()
			controller.abort("client closed")

			const repo = new PgOwnerReadRepository(roDb)
			const result = await repo.listActive({ signal: controller.signal, actor: null }, makeFilter())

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
				const result = await repo.listActive(makeCtx(), makeFilter())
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
				const result = await repo.listActive(makeCtx(), makeFilter())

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
