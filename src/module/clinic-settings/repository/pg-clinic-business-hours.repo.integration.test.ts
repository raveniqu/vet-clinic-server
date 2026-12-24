import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"
import { type Transaction, sql } from "kysely"
import { err } from "neverthrow"
import postgres from "postgres"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicBusinessHoursUnitOfWorkRepos } from "src/module/clinic-settings/domain/clinic-business-hours.repo"
import { PgClinicBusinessHoursReadRepository } from "src/module/clinic-settings/repository/pg-clinic-business-hours-read.repo"
import { PgClinicBusinessHoursRepository } from "src/module/clinic-settings/repository/pg-clinic-business-hours.repo"
import { UpdateClinicBusinessHoursService } from "src/module/clinic-settings/use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import { GetClinicBusinessHoursService } from "src/module/clinic-settings/use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

async function runSeedFile(connectionUri: string): Promise<void> {
	const client = postgres(connectionUri)
	try {
		await client.file(resolve(import.meta.dir, "../../../../db/clinic_business_hours/seed.sql"))
	} finally {
		await client.end()
	}
}

describe("PgClinicBusinessHours repositories (integration)", () => {
	let pg: TestPostgres
	let getService: GetClinicBusinessHoursService
	let updateService: UpdateClinicBusinessHoursService

	beforeAll(async () => {
		pg = await startTestPostgres()
		const uow = new KyselyUnitOfWork<ClinicBusinessHoursUnitOfWorkRepos>(pg.db, (tx) => ({
			clinicBusinessHours: new PgClinicBusinessHoursRepository(tx),
		}))
		getService = new GetClinicBusinessHoursService(new PgClinicBusinessHoursReadRepository(pg.db))
		updateService = new UpdateClinicBusinessHoursService(uow)
	})

	afterAll(async () => {
		await pg.stop()
	})

	beforeEach(async () => {
		await pg.db.deleteFrom("clinic_business_hours").execute()
	})

	describe("DDL constraints & seed", () => {
		describe("Happy cases", () => {
			test("seed.sql is idempotent and inserts 7 Mon-Sun rows 09:00-18:00 open", async () => {
				await runSeedFile(pg.connectionUri)
				await runSeedFile(pg.connectionUri)

				const result = await getService.execute(makeCtx(new AbortController().signal))
				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}

				expect(result.value).toHaveLength(7)
				expect(result.value.map((r) => r.dayOfWeek)).toEqual([1, 2, 3, 4, 5, 6, 7])
				for (const row of result.value) {
					expect(typeof row.id).toBe("number")
					expect(row.openTime).toBe("09:00")
					expect(row.closeTime).toBe("18:00")
					expect(row.isOpen).toBe(true)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("uniq_clinic_business_hours_day_of_week rejects duplicate weekday", async () => {
				await pg.db.insertInto("clinic_business_hours").values({ day_of_week: 1, open_time: "09:00:00", close_time: "18:00:00", is_open: true }).execute()

				let pgError: unknown = null
				try {
					await pg.db.insertInto("clinic_business_hours").values({ day_of_week: 1, open_time: "10:00:00", close_time: "17:00:00", is_open: true }).execute()
				} catch (err) {
					pgError = err
				}

				expect(pgError).not.toBeNull()
				const record = pgError as { code?: string; constraint_name?: string; constraint?: string }
				expect(record.code).toBe("23505")
				expect(record.constraint_name ?? record.constraint).toBe("uniq_clinic_business_hours_day_of_week")
			})

			test("chk_clinic_business_hours_day_of_week rejects 0 and 8", async () => {
				for (const badDay of [0, 8]) {
					let pgError: unknown = null
					try {
						await pg.db.insertInto("clinic_business_hours").values({ day_of_week: badDay, open_time: "09:00:00", close_time: "18:00:00", is_open: true }).execute()
					} catch (err) {
						pgError = err
					}

					expect(pgError).not.toBeNull()
					const record = pgError as { code?: string; constraint_name?: string; constraint?: string }
					expect(record.code).toBe("23514")
					expect(record.constraint_name ?? record.constraint).toBe("chk_clinic_business_hours_day_of_week")
				}
			})

			test("chk_clinic_business_hours_time_range rejects close_time <= open_time, 24:00:00, and non-zero seconds", async () => {
				for (const pair of [
					{ open: "09:00:00", close: "09:00:00" },
					{ open: "18:00:00", close: "09:00:00" },
					{ open: "09:00:00", close: "24:00:00" },
					{ open: "09:00:30", close: "18:00:00" },
					{ open: "09:00:00", close: "18:00:00.5" },
				]) {
					let pgError: unknown = null
					try {
						await pg.db.insertInto("clinic_business_hours").values({ day_of_week: 1, open_time: pair.open, close_time: pair.close, is_open: false }).execute()
					} catch (err) {
						pgError = err
					}

					expect(pgError).not.toBeNull()
					const record = pgError as { code?: string; constraint_name?: string; constraint?: string }
					expect(record.code).toBe("23514")
					expect(record.constraint_name ?? record.constraint).toBe("chk_clinic_business_hours_time_range")
				}
			})
		})
	})

	describe("GetClinicBusinessHoursService & UpdateClinicBusinessHoursService", () => {
		describe("Happy cases", () => {
			test("returns empty array when table has 0 rows", async () => {
				const result = await getService.execute(makeCtx(new AbortController().signal))

				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}
				expect(result.value).toEqual([])
			})

			test("updates changed rows, round-trips TIME <-> HH:mm, and preserves updated_at on unchanged rows", async () => {
				await runSeedFile(pg.connectionUri)
				const initial = await getService.execute(makeCtx(new AbortController().signal))
				expect(initial.isOk()).toBe(true)
				if (initial.isErr()) {
					return
				}

				const mon = initial.value[0]
				const tue = initial.value[1]
				const wed = initial.value[2]
				if (mon === undefined || tue === undefined || wed === undefined) {
					throw new Error("Expected seeded weekday rows")
				}

				await sql`UPDATE clinic_business_hours SET updated_at = '2025-01-01T00:00:00.000Z'`.execute(pg.db)

				const before = await getService.execute(makeCtx(new AbortController().signal))
				if (before.isErr()) {
					throw before.error
				}
				const unchangedUpdatedAtBefore = before.value[0]?.updatedAt

				const updateResult = await updateService.execute(makeCtx(new AbortController().signal), {
					items: [
						{ id: mon.id, openTime: "09:00", closeTime: "18:00", isOpen: true },
						{ id: tue.id, openTime: "08:15", closeTime: "19:45", isOpen: true },
						{ id: wed.id, openTime: "09:00", closeTime: "18:00", isOpen: false },
					],
				})
				expect(updateResult.isOk()).toBe(true)

				const after = await getService.execute(makeCtx(new AbortController().signal))
				expect(after.isOk()).toBe(true)
				if (after.isErr()) {
					return
				}

				const monAfter = after.value.find((r) => r.id === mon.id)
				const tueAfter = after.value.find((r) => r.id === tue.id)
				const wedAfter = after.value.find((r) => r.id === wed.id)

				expect(monAfter?.updatedAt).toBe(unchangedUpdatedAtBefore)
				expect(tueAfter?.openTime).toBe("08:15")
				expect(tueAfter?.closeTime).toBe("19:45")
				expect(tueAfter?.isOpen).toBe(true)
				expect(tueAfter?.updatedAt).not.toBe(unchangedUpdatedAtBefore)
				expect(wedAfter?.isOpen).toBe(false)
				expect(wedAfter?.updatedAt).not.toBe(unchangedUpdatedAtBefore)
			})

			test("findByIdsForUpdate returns rows sorted ascending when given descending IDs", async () => {
				await runSeedFile(pg.connectionUri)
				const initial = await getService.execute(makeCtx(new AbortController().signal))
				if (initial.isErr()) {
					throw initial.error
				}
				const descIds = initial.value.map((r) => r.id).sort((a, b) => b - a)
				const expectedAscIds = [...descIds].sort((a, b) => a - b)

				const uow = new KyselyUnitOfWork<ClinicBusinessHoursUnitOfWorkRepos>(pg.db, (tx) => ({
					clinicBusinessHours: new PgClinicBusinessHoursRepository(tx),
				}))

				const lockedRes = await uow.run(async (repos) => repos.clinicBusinessHours.findByIdsForUpdate(makeCtx(new AbortController().signal), descIds))
				expect(lockedRes.isOk()).toBe(true)
				if (lockedRes.isErr()) {
					return
				}
				expect(lockedRes.value.map((r) => r.id)).toEqual(expectedAscIds)
			})
		})

		describe("Unhappy cases", () => {
			test("returns NotFoundError and leaves valid rows untouched when another id in batch is missing", async () => {
				await runSeedFile(pg.connectionUri)
				const initial = await getService.execute(makeCtx(new AbortController().signal))
				if (initial.isErr()) {
					throw initial.error
				}
				const mon = initial.value[0]
				if (mon === undefined) {
					throw new Error("Expected seeded weekday row")
				}

				const result = await updateService.execute(makeCtx(new AbortController().signal), {
					items: [
						{ id: mon.id, openTime: "07:00", closeTime: "20:00", isOpen: false },
						{ id: 999999, openTime: "09:00", closeTime: "18:00", isOpen: true },
					],
				})

				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(NotFoundError)

				const after = await getService.execute(makeCtx(new AbortController().signal))
				if (after.isErr()) {
					throw after.error
				}
				const monAfter = after.value.find((r) => r.id === mon.id)
				expect(monAfter?.openTime).toBe("09:00")
				expect(monAfter?.closeTime).toBe("18:00")
				expect(monAfter?.isOpen).toBe(true)
				expect(monAfter?.updatedAt).toBe(mon.updatedAt)
			})

			test("returns NotFoundError when table is unseeded", async () => {
				const result = await updateService.execute(makeCtx(new AbortController().signal), {
					items: [{ id: 1, openTime: "09:00", closeTime: "18:00", isOpen: true }],
				})

				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(NotFoundError)
			})
		})

		describe("Exception cases", () => {
			test("KyselyUnitOfWork rolls back earlier applyUpdate when a later step returns err", async () => {
				await runSeedFile(pg.connectionUri)
				const initial = await getService.execute(makeCtx(new AbortController().signal))
				if (initial.isErr()) {
					throw initial.error
				}
				const mon = initial.value[0]
				if (mon === undefined) {
					throw new Error("Expected seeded weekday row")
				}

				const uow = new KyselyUnitOfWork<ClinicBusinessHoursUnitOfWorkRepos>(pg.db, (tx) => ({
					clinicBusinessHours: new PgClinicBusinessHoursRepository(tx),
				}))

				const txRes = await uow.run<void, UnexpectedError>(async (repos) => {
					const firstRes = await repos.clinicBusinessHours.applyUpdate(makeCtx(new AbortController().signal), mon.id, {
						openTime: "07:00",
						closeTime: "21:00",
						isOpen: false,
					})
					if (firstRes.isErr()) {
						return err(new UnexpectedError("Unexpected first update failure", firstRes.error))
					}
					return err(new UnexpectedError("Forced mid-batch failure", null))
				})

				expect(txRes.isErr()).toBe(true)

				const after = await getService.execute(makeCtx(new AbortController().signal))
				if (after.isErr()) {
					throw after.error
				}
				const monAfter = after.value.find((r) => r.id === mon.id)
				expect(monAfter?.openTime).toBe("09:00")
				expect(monAfter?.closeTime).toBe("18:00")
				expect(monAfter?.isOpen).toBe(true)
				expect(monAfter?.updatedAt).toBe(mon.updatedAt)
			})

			test("repo methods return RequestAbortedError immediately without touching DB when already aborted", async () => {
				let dbTouches = 0
				const neverUsedTx = {
					selectFrom() {
						dbTouches++
						throw new Error("DB must not be touched when aborted")
					},
					updateTable() {
						dbTouches++
						throw new Error("DB must not be touched when aborted")
					},
				} as unknown as Transaction<DB>

				const repo = new PgClinicBusinessHoursRepository(neverUsedTx)
				const controller = new AbortController()
				controller.abort("client disconnected")
				const ctx = makeCtx(controller.signal)

				const findRes = await repo.findByIdsForUpdate(ctx, [1, 2])
				expect(findRes.isErr()).toBe(true)
				if (findRes.isErr()) {
					expect(findRes.error).toBeInstanceOf(RequestAbortedError)
				}

				const updateRes = await repo.applyUpdate(ctx, 1, { openTime: "08:00" })
				expect(updateRes.isErr()).toBe(true)
				if (updateRes.isErr()) {
					expect(updateRes.error).toBeInstanceOf(RequestAbortedError)
				}

				expect(dbTouches).toBe(0)
			})

			test("returns RequestAbortedError when signal is aborted", async () => {
				const controller = new AbortController()
				controller.abort("client disconnected")

				const getRes = await getService.execute(makeCtx(controller.signal))
				expect(getRes.isErr()).toBe(true)
				if (getRes.isErr()) {
					expect(getRes.error).toBeInstanceOf(RequestAbortedError)
				}

				const putRes = await updateService.execute(makeCtx(controller.signal), {
					items: [{ id: 1, openTime: "09:00", closeTime: "18:00", isOpen: true }],
				})
				expect(putRes.isErr()).toBe(true)
				if (putRes.isErr()) {
					expect(putRes.error).toBeInstanceOf(RequestAbortedError)
				}
			})
		})
	})
})
