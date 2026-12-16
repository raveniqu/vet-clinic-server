import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { sql } from "kysely"
import { err } from "neverthrow"

import type { Clock } from "src/core/clock"
import { ConflictError, DomainValidationError, NotFoundError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { AesGcmTaxIdCipher } from "src/module/owner/aes-gcm-tax-id-cipher"
import type { OwnerUnitOfWorkRepos } from "src/module/owner/domain/owner.repo"
import { DeleteOwnerService } from "src/module/owner/use-case/command/delete-owner/delete-owner.service"
import {
	type RegisterIndividualOwnerRequest,
	type RegisterJuristicOwnerRequest,
	RegisterOwnerService,
} from "src/module/owner/use-case/command/register-owner/register-owner.service"
import { type UpdateIndividualOwnerRequest, type UpdateJuristicOwnerRequest, UpdateOwnerService } from "src/module/owner/use-case/command/update-owner/update-owner.service"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"
import { PgOwnerReadRepository } from "./pg-owner-read.repo"
import { PgOwnerRepository } from "./pg-owner.repo"

let pg: TestPostgres

const TEST_ENCRYPTION_KEY = new Uint8Array(32).fill(0x11)
const TEST_HMAC_KEY = new Uint8Array(32).fill(0x22)
const cipher = new AesGcmTaxIdCipher({ encryptionKey: TEST_ENCRYPTION_KEY, hmacKey: TEST_HMAC_KEY })

function createServices(nowIso: string) {
	const uow = new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(pg.db, (tx) => ({
		owners: new PgOwnerRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	const clock: Clock = { now: () => new Date(nowIso) }
	return {
		register: new RegisterOwnerService(uow, clock, cipher, { nextTwoLetters: () => "AB" }),
		update: new UpdateOwnerService(uow, clock, cipher),
		delete: new DeleteOwnerService(uow),
		read: new PgOwnerReadRepository(pg.db),
	}
}

function makeIndividualRegisterRequest(overrides?: Partial<RegisterIndividualOwnerRequest>): RegisterIndividualOwnerRequest {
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

function makeJuristicRegisterRequest(overrides?: Partial<RegisterJuristicOwnerRequest>): RegisterJuristicOwnerRequest {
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

describe("PgOwnerRepository update & UpdateOwnerService (Postgres integration)", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("updates INDIVIDUAL and JURISTIC owners preserving owner_code and created_at, skipping unchanged tax_id encryption and re-encrypting changed tax_id", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()

				const indReg = await services.register.execute(ctx, makeIndividualRegisterRequest())
				expect(indReg.isOk()).toBe(true)
				if (!indReg.isOk()) {
					return
				}
				const indId = indReg.value.id

				const beforeIndRow = await pg.db
					.selectFrom("owners")
					.select(["code", "tax_id", "tax_id_hash", "created_at", "updated_at"])
					.where("id", "=", String(indId))
					.executeTakeFirstOrThrow()

				const updateSameTaxId: UpdateIndividualOwnerRequest = {
					...makeIndividualRegisterRequest(),
					ownerId: indId,
					prefix: "MRS",
					firstName: "สมหญิง",
					lastName: "รักแมว",
					dateOfBirth: "1992-02-29",
					gender: "FEMALE",
					phoneNo: "0991112222",
					email: "Somying@Example.COM",
					lineId: "SomYing.Line",
					acquisitionChannel: "LINE_OA",
				}
				const res1 = await services.update.execute(ctx, updateSameTaxId)
				expect(res1.isOk()).toBe(true)

				const afterSameTaxRow = await pg.db
					.selectFrom("owners")
					.select(["code", "tax_id", "tax_id_hash", "date_of_birth", "created_at", "updated_at"])
					.where("id", "=", String(indId))
					.executeTakeFirstOrThrow()
				expect(afterSameTaxRow.code).toBe(beforeIndRow.code)
				expect(afterSameTaxRow.created_at.getTime()).toBe(beforeIndRow.created_at.getTime())
				expect(afterSameTaxRow.tax_id).toBe(beforeIndRow.tax_id)
				expect(afterSameTaxRow.tax_id_hash).toBe(beforeIndRow.tax_id_hash)
				expect(afterSameTaxRow.date_of_birth?.toISOString().slice(0, 10)).toBe("1992-02-29")
				expect(afterSameTaxRow.updated_at.getTime()).toBeGreaterThanOrEqual(beforeIndRow.updated_at.getTime())

				const res2 = await services.update.execute(ctx, { ...updateSameTaxId, taxId: "1234567890123" })
				expect(res2.isOk()).toBe(true)

				const afterChangedTaxRow = await pg.db
					.selectFrom("owners")
					.select(["tax_id", "tax_id_hash", "updated_at"])
					.where("id", "=", String(indId))
					.executeTakeFirstOrThrow()
				expect(afterChangedTaxRow.tax_id).not.toBe(beforeIndRow.tax_id)
				expect(afterChangedTaxRow.tax_id_hash).not.toBe(beforeIndRow.tax_id_hash)

				await Bun.sleep(15)
				const indNoop = await services.update.execute(ctx, { ...updateSameTaxId, taxId: "1234567890123" })
				expect(indNoop.isOk()).toBe(true)
				const afterIndNoopRow = await pg.db.selectFrom("owners").select("updated_at").where("id", "=", String(indId)).executeTakeFirstOrThrow()
				expect(afterIndNoopRow.updated_at.getTime()).toBe(afterChangedTaxRow.updated_at.getTime())

				const indProfile = await services.read.findActiveById(ctx, indId)
				expect(indProfile.isOk()).toBe(true)
				if (indProfile.isOk() && indProfile.value !== null && indProfile.value.type === "INDIVIDUAL") {
					expect(indProfile.value.taxId).not.toBeNull()
					if (indProfile.value.taxId === null) {
						return
					}
					const decrypted = cipher.decrypt(indProfile.value.taxId)
					expect(decrypted.isOk() && decrypted.value).toBe("1234567890123")
					expect(indProfile.value.dateOfBirth).toBe("1992-02-29")
					expect(indProfile.value.email).toBe("somying@example.com")
					expect(indProfile.value.lineId).toBe("SomYing.Line")
				}

				const jurReg = await services.register.execute(ctx, makeJuristicRegisterRequest())
				expect(jurReg.isOk()).toBe(true)
				if (!jurReg.isOk()) {
					return
				}
				const jurId = jurReg.value.id

				const jurUpdate: UpdateJuristicOwnerRequest = {
					...makeJuristicRegisterRequest(),
					ownerId: jurId,
					prefix: "NON_PROFIT",
					firstName: "มูลนิธิรักษ์สัตว์",
					taxId: "0999999999999",
				}
				const res3 = await services.update.execute(ctx, jurUpdate)
				expect(res3.isOk()).toBe(true)

				const jurRow = await pg.db
					.selectFrom("owners")
					.select(["tax_id", "tax_id_hash", "last_name", "date_of_birth", "gender"])
					.where("id", "=", String(jurId))
					.executeTakeFirstOrThrow()
				expect(jurRow.tax_id).toBe("0999999999999")
				expect(jurRow.tax_id_hash).toBeNull()
				expect(jurRow.last_name).toBeNull()
				expect(jurRow.date_of_birth).toBeNull()
				expect(jurRow.gender).toBeNull()
			})

			test("clears email and line_id to NULL via both explicit null and omitted fields", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()

				const reg = await services.register.execute(ctx, makeJuristicRegisterRequest())
				expect(reg.isOk()).toBe(true)
				if (!reg.isOk()) {
					return
				}
				const ownerId = reg.value.id

				const clearNull = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					email: null,
					lineId: null,
				})
				expect(clearNull.isOk()).toBe(true)

				const row1 = await pg.db.selectFrom("owners").select(["email", "line_id"]).where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				expect(row1.email).toBeNull()
				expect(row1.line_id).toBeNull()

				const restore = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					email: "restored@example.com",
					lineId: "restored.line",
				})
				expect(restore.isOk()).toBe(true)

				const { email: _e, lineId: _l, ...rest } = makeJuristicRegisterRequest()
				const clearOmitted = await services.update.execute(ctx, {
					...rest,
					ownerId: ownerId,
				})
				expect(clearOmitted.isOk()).toBe(true)

				const row2 = await pg.db.selectFrom("owners").select(["email", "line_id"]).where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				expect(row2.email).toBeNull()
				expect(row2.line_id).toBeNull()
			})

			test("handles address in-place updates, billing insert/soft-delete/re-add, default swaps, and missing residential self-heal", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()

				const reg = await services.register.execute(ctx, makeJuristicRegisterRequest())
				expect(reg.isOk()).toBe(true)
				if (!reg.isOk()) {
					return
				}
				const ownerId = reg.value.id

				const initialAddrs = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(ownerId)).execute()
				expect(initialAddrs).toHaveLength(1)
				const residentialId = initialAddrs[0]?.id
				expect(residentialId).toBeDefined()
				if (residentialId === undefined) {
					return
				}

				const addBillingAsDefault = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					addresses: {
						residential: {
							isDefault: false,
							addressLine: "1/1 New Res",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: {
							isDefault: true,
							addressLine: "2/2 Billing",
							subdistrict: "SubB",
							district: "DistB",
							province: "ProvB",
							postalCode: "10200",
						},
					},
				})
				expect(addBillingAsDefault.isOk()).toBe(true)

				const afterAdd = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(ownerId)).where("deleted_at", "is", null).execute()
				expect(afterAdd).toHaveLength(2)
				const resAfterAdd = afterAdd.find((a) => a.type === "RESIDENTIAL")
				const bilAfterAdd = afterAdd.find((a) => a.type === "BILLING")
				expect(resAfterAdd?.id).toBe(residentialId)
				expect(resAfterAdd?.is_default).toBe(false)
				expect(bilAfterAdd?.is_default).toBe(true)
				const firstBillingId = bilAfterAdd?.id
				expect(firstBillingId).toBeDefined()
				if (firstBillingId === undefined) {
					return
				}

				const swapBackToResidential = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					addresses: {
						residential: {
							isDefault: true,
							addressLine: "1/1 New Res",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: {
							isDefault: false,
							addressLine: "2/2 Billing Updated",
							subdistrict: "SubB",
							district: "DistB",
							province: "ProvB",
							postalCode: "10200",
						},
					},
				})
				expect(swapBackToResidential.isOk()).toBe(true)

				const afterSwap = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(ownerId)).where("deleted_at", "is", null).execute()
				expect(afterSwap.find((a) => a.type === "BILLING")?.id).toBe(firstBillingId)
				expect(afterSwap.find((a) => a.type === "RESIDENTIAL")?.is_default).toBe(true)

				const makeBillingDefaultAgain = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					addresses: {
						residential: {
							isDefault: false,
							addressLine: "1/1 New Res",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: {
							isDefault: true,
							addressLine: "2/2 Billing Updated",
							subdistrict: "SubB",
							district: "DistB",
							province: "ProvB",
							postalCode: "10200",
						},
					},
				})
				expect(makeBillingDefaultAgain.isOk()).toBe(true)

				const removeDefaultBilling = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					addresses: {
						residential: {
							isDefault: false,
							addressLine: "1/1 New Res",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: null,
					},
				})
				expect(removeDefaultBilling.isOk()).toBe(true)

				const allRowsAfterRemove = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(ownerId)).orderBy("id", "asc").execute()
				expect(allRowsAfterRemove.find((a) => a.id === firstBillingId)?.deleted_at).not.toBeNull()
				expect(allRowsAfterRemove.find((a) => a.id === firstBillingId)?.is_default).toBe(false)
				expect(allRowsAfterRemove.find((a) => a.id === residentialId)?.is_default).toBe(true)

				const reAddBilling = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					addresses: {
						residential: {
							isDefault: true,
							addressLine: "1/1 New Res",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: {
							isDefault: false,
							addressLine: "3/3 Re-added Billing",
							subdistrict: "SubC",
							district: "DistC",
							province: "ProvC",
							postalCode: "10300",
						},
					},
				})
				expect(reAddBilling.isOk()).toBe(true)

				const allRowsAfterReAdd = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(ownerId)).orderBy("id", "asc").execute()
				const billingRows = allRowsAfterReAdd.filter((a) => a.type === "BILLING")
				expect(billingRows).toHaveLength(2)
				expect(billingRows[0]?.id).toBe(firstBillingId)
				expect(billingRows[0]?.deleted_at).not.toBeNull()
				expect(billingRows[1]?.deleted_at).toBeNull()

				await pg.db.deleteFrom("owner_addresses").where("id", "=", residentialId).execute()
				const selfHeal = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					addresses: {
						residential: {
							isDefault: true,
							addressLine: "9/9 Self-healed Res",
							subdistrict: "SubH",
							district: "DistH",
							province: "ProvH",
							postalCode: "10400",
						},
						billing: null,
					},
				})
				expect(selfHeal.isOk()).toBe(true)
				const healedRes = await pg.db
					.selectFrom("owner_addresses")
					.selectAll()
					.where("owner_id", "=", String(ownerId))
					.where("type", "=", "RESIDENTIAL")
					.where("deleted_at", "is", null)
					.executeTakeFirst()
				expect(healedRes?.address_line).toBe("9/9 Self-healed Res")
				expect(healedRes?.is_default).toBe(true)
			})

			test("appends only changed consent rows, bumps updated_at on any change, and skips all writes on total no-op", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()

				const reg = await services.register.execute(ctx, makeJuristicRegisterRequest())
				expect(reg.isOk()).toBe(true)
				if (!reg.isOk()) {
					return
				}
				const ownerId = reg.value.id

				const baseOwner = await pg.db.selectFrom("owners").select("updated_at").where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				const baseConsents = await pg.db.selectFrom("owner_consents").selectAll().where("owner_id", "=", String(ownerId)).execute()
				expect(baseConsents).toHaveLength(2)

				await Bun.sleep(15)
				const noopRes = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
				})
				expect(noopRes.isOk()).toBe(true)

				const afterNoopOwner = await pg.db.selectFrom("owners").select("updated_at").where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				const afterNoopConsents = await pg.db.selectFrom("owner_consents").selectAll().where("owner_id", "=", String(ownerId)).execute()
				expect(afterNoopOwner.updated_at.getTime()).toBe(baseOwner.updated_at.getTime())
				expect(afterNoopConsents).toHaveLength(2)

				await Bun.sleep(15)
				const consentOnlyChange = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
					consents: {
						privacyPolicy: true,
						appointment: true,
					},
				})
				expect(consentOnlyChange.isOk()).toBe(true)

				const afterConsentOwner = await pg.db.selectFrom("owners").select("updated_at").where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				const afterConsentRows = await pg.db.selectFrom("owner_consents").selectAll().where("owner_id", "=", String(ownerId)).orderBy("id", "asc").execute()
				expect(afterConsentOwner.updated_at.getTime()).toBeGreaterThan(baseOwner.updated_at.getTime())
				expect(afterConsentRows).toHaveLength(3)
				expect(afterConsentRows.slice(2).map((r) => ({ type: r.type, isGranted: r.is_granted }))).toEqual([{ type: "APPOINTMENT", isGranted: true }])
			})

			test("completes emergency INDIVIDUAL owner (tax_id NULL, 0 addresses, 0 consents) -> encrypts/hashes tax_id, inserts residential address, and appends both PRIVACY_POLICY (true) and APPOINTMENT (false) rows", async () => {
				const services = createServices("2026-12-11T10:00:00.000Z")
				const ctx = makeCtx()
				const inserted = await pg.db
					.insertInto("owners")
					.values({
						code: "OWN-202612-EM0077",
						type: "INDIVIDUAL",
						prefix: "MR",
						first_name: "ฉุกเฉิน",
						last_name: null,
						tax_id: null,
						tax_id_hash: null,
						date_of_birth: null,
						gender: null,
						phone_no: "0890007777",
						email: null,
						line_id: null,
						acquisition_channel: "WALK_IN",
					})
					.returning("id")
					.executeTakeFirstOrThrow()
				const ownerId = Number(inserted.id)

				const updateRes = await services.update.execute(ctx, {
					ownerId: ownerId,
					type: "INDIVIDUAL",
					prefix: "MR",
					firstName: "ฉุกเฉิน",
					lastName: "ใจดี",
					taxId: "8627480061811",
					dateOfBirth: "1990-05-15",
					gender: "MALE",
					phoneNo: "0890007777",
					email: null,
					lineId: null,
					acquisitionChannel: "WALK_IN",
					addresses: {
						residential: {
							isDefault: true,
							addressLine: "12/34 ถนนพระราม 9",
							subdistrict: "ห้วยขวาง",
							district: "ห้วยขวาง",
							province: "กรุงเทพมหานคร",
							postalCode: "10310",
						},
						billing: null,
					},
					consents: {
						privacyPolicy: true,
						appointment: false,
					},
				})
				expect(updateRes.isOk()).toBe(true)

				const row = await pg.db.selectFrom("owners").selectAll().where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				expect(row.last_name).toBe("ใจดี")
				expect(row.tax_id).not.toBeNull()
				expect(row.tax_id_hash).toBe(cipher.hash("8627480061811")._unsafeUnwrap())
				if (row.tax_id !== null) {
					expect(cipher.decrypt(row.tax_id)._unsafeUnwrap()).toBe("8627480061811")
				}

				const addrRows = await pg.db.selectFrom("owner_addresses").selectAll().where("owner_id", "=", String(ownerId)).execute()
				expect(addrRows).toHaveLength(1)
				expect(addrRows[0]?.type).toBe("RESIDENTIAL")
				expect(addrRows[0]?.is_default).toBe(true)

				const consentRows = await pg.db.selectFrom("owner_consents").select(["type", "is_granted"]).where("owner_id", "=", String(ownerId)).orderBy("type", "asc").execute()
				expect(consentRows).toEqual([
					{ type: "APPOINTMENT", is_granted: false },
					{ type: "PRIVACY_POLICY", is_granted: true },
				])
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError on unknown id or soft-deleted owner, and DomainValidationError on immutable type change", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()

				const missing = await services.update.execute(ctx, { ...makeJuristicRegisterRequest(), ownerId: 99999 })
				expect(missing.isErr()).toBe(true)
				if (missing.isErr()) {
					expect(missing.error).toBeInstanceOf(NotFoundError)
				}

				const reg = await services.register.execute(ctx, makeIndividualRegisterRequest())
				expect(reg.isOk()).toBe(true)
				if (!reg.isOk()) {
					return
				}
				const ownerId = reg.value.id

				const typeChange = await services.update.execute(ctx, {
					...makeJuristicRegisterRequest(),
					ownerId: ownerId,
				})
				expect(typeChange.isErr()).toBe(true)
				if (typeChange.isErr()) {
					expect(typeChange.error).toBeInstanceOf(DomainValidationError)
					expect(typeChange.error.message).toBe("Owner type cannot be changed.")
				}

				await services.delete.execute(ctx, { ownerId: ownerId })
				const softDeleted = await services.update.execute(ctx, { ...makeIndividualRegisterRequest(), ownerId: ownerId })
				expect(softDeleted.isErr()).toBe(true)
				if (softDeleted.isErr()) {
					expect(softDeleted.error).toBeInstanceOf(NotFoundError)
				}
			})

			test("returns ConflictError on active collisions (tax_id, phone_no, email, line_id) while allowing reuse of soft-deleted owner identifiers", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()

				const owner1 = await services.register.execute(ctx, makeIndividualRegisterRequest())
				const owner2 = await services.register.execute(
					ctx,
					makeIndividualRegisterRequest({
						taxId: "1111111111111",
						phoneNo: "0811111111",
						email: "other@example.com",
						lineId: "other.line",
					})
				)
				expect(owner1.isOk() && owner2.isOk()).toBe(true)
				if (!owner1.isOk() || !owner2.isOk()) {
					return
				}

				const conflictTax = await services.update.execute(ctx, {
					...makeIndividualRegisterRequest(),
					ownerId: owner1.value.id,
					taxId: "1111111111111",
				})
				expect(conflictTax.isErr()).toBe(true)
				if (conflictTax.isErr()) {
					expect(conflictTax.error).toBeInstanceOf(ConflictError)
					expect(conflictTax.error.message).toBe("An active owner with this tax_id already exists.")
				}

				const conflictPhone = await services.update.execute(ctx, {
					...makeIndividualRegisterRequest(),
					ownerId: owner1.value.id,
					phoneNo: "0811111111",
				})
				expect(conflictPhone.isErr() && conflictPhone.error).toBeInstanceOf(ConflictError)

				const conflictEmail = await services.update.execute(ctx, {
					...makeIndividualRegisterRequest(),
					ownerId: owner1.value.id,
					email: "OTHER@EXAMPLE.COM",
				})
				expect(conflictEmail.isErr() && conflictEmail.error).toBeInstanceOf(ConflictError)

				const conflictLine = await services.update.execute(ctx, {
					...makeIndividualRegisterRequest(),
					ownerId: owner1.value.id,
					lineId: "other.line",
				})
				expect(conflictLine.isErr() && conflictLine.error).toBeInstanceOf(ConflictError)

				await services.delete.execute(ctx, { ownerId: owner2.value.id })
				const reuseDeleted = await services.update.execute(ctx, {
					...makeIndividualRegisterRequest(),
					ownerId: owner1.value.id,
					taxId: "1111111111111",
					phoneNo: "0811111111",
					email: "other@example.com",
					lineId: "other.line",
				})
				expect(reuseDeleted.isOk()).toBe(true)
			})
		})

		describe("Exception cases", () => {
			test("serializes concurrent PUT vs PUT and PUT vs DELETE via FOR UPDATE, and rolls back atomically on mid-transaction failure", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()

				const reg = await services.register.execute(ctx, makeJuristicRegisterRequest())
				expect(reg.isOk()).toBe(true)
				if (!reg.isOk()) {
					return
				}
				const ownerId = reg.value.id

				const [putA, putB] = await Promise.all([
					services.update.execute(ctx, {
						...makeJuristicRegisterRequest(),
						ownerId: ownerId,
						firstName: "Update A",
						addresses: {
							residential: {
								isDefault: false,
								addressLine: "1/1 Res A",
								subdistrict: "Sub",
								district: "Dist",
								province: "Prov",
								postalCode: "10110",
							},
							billing: {
								isDefault: true,
								addressLine: "2/2 Bil A",
								subdistrict: "SubB",
								district: "DistB",
								province: "ProvB",
								postalCode: "10200",
							},
						},
						consents: {
							privacyPolicy: true,
							appointment: true,
						},
					}),
					services.update.execute(ctx, {
						...makeJuristicRegisterRequest(),
						ownerId: ownerId,
						firstName: "Update B",
						addresses: {
							residential: {
								isDefault: true,
								addressLine: "1/1 Res B",
								subdistrict: "Sub",
								district: "Dist",
								province: "Prov",
								postalCode: "10110",
							},
							billing: null,
						},
						consents: {
							privacyPolicy: true,
							appointment: true,
						},
					}),
				])
				expect(putA.isOk()).toBe(true)
				expect(putB.isOk()).toBe(true)

				const appointmentRows = await pg.db
					.selectFrom("owner_consents")
					.select(["id", "is_granted"])
					.where("owner_id", "=", String(ownerId))
					.where("type", "=", "APPOINTMENT")
					.execute()
				expect(appointmentRows).toHaveLength(2)
				expect(appointmentRows.filter((row) => row.is_granted)).toHaveLength(1)

				const failingUow = new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(pg.db, (tx) => {
					const repo = new PgOwnerRepository(tx)
					return {
						owners: {
							create: repo.create.bind(repo),
							softDeleteActive: repo.softDeleteActive.bind(repo),
							findActiveForUpdate: repo.findActiveForUpdate.bind(repo),
							applyUpdate: async () => err(new UnexpectedError("simulated mid-tx failure", new Error("boom"))),
						},
						sequences: new PgRunningNumberSequenceRepository(tx),
					}
				})
				const failingUpdate = new UpdateOwnerService(failingUow, { now: () => new Date("2026-11-28T10:00:00.000Z") }, cipher)

				const beforeFail = await pg.db.selectFrom("owners").select(["first_name", "updated_at"]).where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				const failRes = await failingUpdate.execute(ctx, { ...makeJuristicRegisterRequest(), ownerId: ownerId, firstName: "Should Rollback" })
				expect(failRes.isErr()).toBe(true)
				if (failRes.isErr()) {
					expect(failRes.error).toBeInstanceOf(UnexpectedError)
				}
				const afterFail = await pg.db.selectFrom("owners").select(["first_name", "updated_at"]).where("id", "=", String(ownerId)).executeTakeFirstOrThrow()
				expect(afterFail.first_name).toBe(beforeFail.first_name)
				expect(afterFail.updated_at.getTime()).toBe(beforeFail.updated_at.getTime())

				const [putC, del] = await Promise.all([
					services.update.execute(ctx, { ...makeJuristicRegisterRequest(), ownerId: ownerId, firstName: "Concurrent Put" }),
					services.delete.execute(ctx, { ownerId: ownerId }),
				])
				expect(del.isOk()).toBe(true)
				if (putC.isErr()) {
					expect(putC.error).toBeInstanceOf(NotFoundError)
				}
			})

			test("findActiveForUpdate returns UnexpectedError when an unrecognized owner_consents.type exists in Postgres", async () => {
				const services = createServices("2026-11-28T10:00:00.000Z")
				const ctx = makeCtx()
				const reg = await services.register.execute(ctx, makeJuristicRegisterRequest())
				expect(reg.isOk()).toBe(true)
				if (reg.isErr()) {
					return
				}
				const ownerId = reg.value.id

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

					const uow = new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(pg.db, (tx) => ({
						owners: new PgOwnerRepository(tx),
						sequences: new PgRunningNumberSequenceRepository(tx),
					}))
					const res = await uow.run((repos) => repos.owners.findActiveForUpdate(ctx, ownerId))

					expect(res.isErr()).toBe(true)
					if (res.isErr()) {
						expect(res.error).toBeInstanceOf(UnexpectedError)
					}
				} finally {
					await pg.db.deleteFrom("owner_consents").where("type", "=", "MARKETING").execute()
					await sql`ALTER TABLE owner_consents ADD CONSTRAINT chk_owner_consents_type CHECK (type IN ('PRIVACY_POLICY', 'APPOINTMENT'))`.execute(pg.db)
				}
			})
		})
	})
})
