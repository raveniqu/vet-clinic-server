import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"
import { sql } from "kysely"
import postgres from "postgres"

import { NotFoundError, RequestAbortedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicProfileUnitOfWorkRepos } from "src/module/clinic-settings/domain/clinic-profile.repo"
import { PgClinicProfileReadRepository } from "src/module/clinic-settings/repository/pg-clinic-profile-read.repo"
import { PgClinicProfileRepository } from "src/module/clinic-settings/repository/pg-clinic-profile.repo"
import { UpdateClinicProfileService } from "src/module/clinic-settings/use-case/command/update-clinic-profile/update-clinic-profile.service"
import { GetClinicProfileService } from "src/module/clinic-settings/use-case/query/get-clinic-profile/get-clinic-profile.service"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

async function runSeedFile(connectionUri: string): Promise<void> {
	const client = postgres(connectionUri)
	try {
		await client.file(resolve(import.meta.dir, "../../../../db/clinic_profile/seed.sql"))
	} finally {
		await client.end()
	}
}

describe("PgClinicProfile repositories (integration)", () => {
	let pg: TestPostgres
	let getService: GetClinicProfileService
	let updateService: UpdateClinicProfileService

	beforeAll(async () => {
		pg = await startTestPostgres()
		const uow = new KyselyUnitOfWork<ClinicProfileUnitOfWorkRepos>(pg.db, (tx) => ({
			clinicProfiles: new PgClinicProfileRepository(tx),
		}))
		getService = new GetClinicProfileService(new PgClinicProfileReadRepository(pg.db))
		updateService = new UpdateClinicProfileService(uow)
	})

	afterAll(async () => {
		await pg.stop()
	})

	beforeEach(async () => {
		await pg.db.deleteFrom("clinic_profile").execute()
	})

	describe("DDL constraints & seed", () => {
		describe("Happy cases", () => {
			test("seed.sql is idempotent and inserts neutral default row", async () => {
				await runSeedFile(pg.connectionUri)
				await runSeedFile(pg.connectionUri)

				const rows = await pg.db.selectFrom("clinic_profile").selectAll().execute()
				expect(rows).toHaveLength(1)
				expect(rows[0]?.clinic_name).toBe("Vet Clinic")
				expect(rows[0]?.is_vat_registered).toBe(false)
				expect(Number(rows[0]?.vat_rate)).toBe(7)
				expect(rows[0]?.tax_id).toBeNull()
			})
		})

		describe("Unhappy cases", () => {
			test("uniq_clinic_profile_singleton rejects inserting a second row", async () => {
				await pg.db.insertInto("clinic_profile").values({ clinic_name: "First Clinic", is_vat_registered: false, vat_rate: 7 }).execute()

				let pgError: unknown = null
				try {
					await pg.db.insertInto("clinic_profile").values({ clinic_name: "Second Clinic", is_vat_registered: false, vat_rate: 7 }).execute()
				} catch (err) {
					pgError = err
				}

				expect(pgError).not.toBeNull()
				const record = pgError as { code?: string; constraint_name?: string; constraint?: string }
				expect(record.code).toBe("23505")
				expect(record.constraint_name ?? record.constraint).toBe("uniq_clinic_profile_singleton")
			})

			test("chk_clinic_profile_vat_rate rejects values below 0 or above 100", async () => {
				for (const badRate of [-0.01, 100.01]) {
					let pgError: unknown = null
					try {
						await pg.db.insertInto("clinic_profile").values({ clinic_name: "Bad VAT", is_vat_registered: true, vat_rate: badRate }).execute()
					} catch (err) {
						pgError = err
					}

					expect(pgError).not.toBeNull()
					const record = pgError as { code?: string; constraint_name?: string; constraint?: string }
					expect(record.code).toBe("23514")
					expect(record.constraint_name ?? record.constraint).toBe("chk_clinic_profile_vat_rate")
				}
			})
		})
	})

	describe("GetClinicProfileService & UpdateClinicProfileService", () => {
		describe("Happy cases", () => {
			test("reads seeded row with NUMERIC(5,2) parsed to JS number, updates modified fields, and preserves updated_at on no-op", async () => {
				await runSeedFile(pg.connectionUri)
				const initial = await getService.execute(makeCtx(new AbortController().signal))
				expect(initial.isOk()).toBe(true)
				if (initial.isErr()) {
					return
				}
				expect(typeof initial.value.id).toBe("number")
				expect(typeof initial.value.vatRate).toBe("number")
				expect(initial.value.vatRate).toBe(7)

				const id = initial.value.id
				const updatePayload = {
					id: id,
					clinicName: "Siam Vet Clinic",
					licenseNo: "LIC-2026-01",
					taxId: "0105560012345",
					isVatRegistered: true,
					vatRate: 7.25,
					phoneNo: "0812345678",
					lineOaId: "@siamvet",
					addressLine: "123 Sukhumvit Rd",
					subdistrict: "Khlong Toei Nuea",
					district: "Watthana",
					province: "Bangkok",
					postalCode: "10110",
				}

				await Bun.sleep(20)
				const updateRes = await updateService.execute(makeCtx(new AbortController().signal), updatePayload)
				expect(updateRes.isOk()).toBe(true)

				const afterUpdate = await getService.execute(makeCtx(new AbortController().signal))
				expect(afterUpdate.isOk()).toBe(true)
				if (afterUpdate.isErr()) {
					return
				}
				expect(afterUpdate.value.clinicName).toBe("Siam Vet Clinic")
				expect(afterUpdate.value.taxId).toBe("0105560012345")
				expect(afterUpdate.value.isVatRegistered).toBe(true)
				expect(afterUpdate.value.vatRate).toBe(7.25)
				expect(afterUpdate.value.updatedAt).not.toBe(initial.value.updatedAt)

				// No-op update must preserve updated_at
				await Bun.sleep(20)
				const noopRes = await updateService.execute(makeCtx(new AbortController().signal), {
					...updatePayload,
					clinicName: "  Siam Vet Clinic  ",
				})
				expect(noopRes.isOk()).toBe(true)

				const afterNoop = await getService.execute(makeCtx(new AbortController().signal))
				expect(afterNoop.isOk()).toBe(true)
				if (afterNoop.isErr()) {
					return
				}
				expect(afterNoop.value.updatedAt).toBe(afterUpdate.value.updatedAt)

				// Toggling is_vat_registered=false resets vat_rate to 7.00
				await Bun.sleep(20)
				const toggleOff = await updateService.execute(makeCtx(new AbortController().signal), {
					...updatePayload,
					isVatRegistered: false,
					vatRate: 5,
				})
				expect(toggleOff.isOk()).toBe(true)

				const afterToggle = await getService.execute(makeCtx(new AbortController().signal))
				expect(afterToggle.isOk()).toBe(true)
				if (afterToggle.isErr()) {
					return
				}
				expect(afterToggle.value.isVatRegistered).toBe(false)
				expect(afterToggle.value.vatRate).toBe(7)
			})

			test("SELECT ... FOR UPDATE serializes concurrent updates cleanly and skips no-op after lock release", async () => {
				await runSeedFile(pg.connectionUri)
				const initial = await getService.execute(makeCtx(new AbortController().signal))
				expect(initial.isOk()).toBe(true)
				if (initial.isErr()) {
					return
				}
				const id = initial.value.id

				let releaseLock: (() => void) | undefined
				let resolveLock: (() => void) | undefined
				const lockAcquired = new Promise<void>((resolve) => {
					resolveLock = resolve
				})
				const gate = new Promise<void>((resolve) => {
					releaseLock = resolve
				})

				const holder = pg.db.transaction().execute(async (tx) => {
					await tx.selectFrom("clinic_profile").select("id").where("id", "=", String(id)).forUpdate().executeTakeFirstOrThrow()
					resolveLock?.()
					await gate
					const updated = await tx
						.updateTable("clinic_profile")
						.set({ clinic_name: "Locked First", updated_at: sql<Date>`NOW()` })
						.where("id", "=", String(id))
						.returning("updated_at")
						.executeTakeFirstOrThrow()
					return updated.updated_at.toISOString()
				})

				await lockAcquired
				await Bun.sleep(20)
				let updateFinished = false
				const updatePromise = updateService
					.execute(makeCtx(new AbortController().signal), {
						id: id,
						clinicName: "Locked First",
						licenseNo: null,
						taxId: null,
						isVatRegistered: false,
						vatRate: null,
						phoneNo: null,
						lineOaId: null,
						addressLine: null,
						subdistrict: null,
						district: null,
						province: null,
						postalCode: null,
					})
					.then((res) => {
						updateFinished = true
						return res
					})

				await Bun.sleep(50)
				expect(updateFinished).toBe(false)
				releaseLock?.()

				const holderUpdatedAt = await holder
				const result = await updatePromise
				expect(result.isOk()).toBe(true)

				const finalRow = await getService.execute(makeCtx(new AbortController().signal))
				expect(finalRow.isOk()).toBe(true)
				if (finalRow.isOk()) {
					expect(finalRow.value.clinicName).toBe("Locked First")
					expect(finalRow.value.updatedAt).toBe(holderUpdatedAt)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError on empty table for both GET and PUT", async () => {
				const getRes = await getService.execute(makeCtx(new AbortController().signal))
				expect(getRes.isErr()).toBe(true)
				if (getRes.isErr()) {
					expect(getRes.error).toBeInstanceOf(NotFoundError)
				}

				const putRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: 1,
					clinicName: "Clinic",
					licenseNo: null,
					taxId: null,
					isVatRegistered: false,
					vatRate: null,
					phoneNo: null,
					lineOaId: null,
					addressLine: null,
					subdistrict: null,
					district: null,
					province: null,
					postalCode: null,
				})
				expect(putRes.isErr()).toBe(true)
				if (putRes.isErr()) {
					expect(putRes.error).toBeInstanceOf(NotFoundError)
				}
			})

			test("returns NotFoundError on PUT with mismatched id", async () => {
				await runSeedFile(pg.connectionUri)
				const initial = await getService.execute(makeCtx(new AbortController().signal))
				expect(initial.isOk()).toBe(true)
				if (initial.isErr()) {
					return
				}

				const putRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: initial.value.id + 999,
					clinicName: "Clinic",
					licenseNo: null,
					taxId: null,
					isVatRegistered: false,
					vatRate: null,
					phoneNo: null,
					lineOaId: null,
					addressLine: null,
					subdistrict: null,
					district: null,
					province: null,
					postalCode: null,
				})
				expect(putRes.isErr()).toBe(true)
				if (putRes.isErr()) {
					expect(putRes.error).toBeInstanceOf(NotFoundError)
				}
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is aborted", async () => {
				const controller = new AbortController()
				controller.abort(new Error("gone"))

				const res = await getService.execute(makeCtx(controller.signal))
				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(RequestAbortedError)
				}
			})
		})
	})
})
