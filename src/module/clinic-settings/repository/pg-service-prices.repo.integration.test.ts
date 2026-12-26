import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"
import { sql } from "kysely"
import postgres from "postgres"

import type { Clock } from "src/core/clock"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { doEffectiveRangesOverlap } from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-price.repo"
import { PgServiceCatalogsRepository } from "src/module/clinic-settings/repository/pg-service-catalogs.repo"
import { PgServicePricesReadRepository } from "src/module/clinic-settings/repository/pg-service-prices-read.repo"
import { PgServicePricesRepository } from "src/module/clinic-settings/repository/pg-service-prices.repo"
import { CreateServicePriceService } from "src/module/clinic-settings/use-case/command/create-service-price/create-service-price.service"
import { TransitionServicePriceStatusService } from "src/module/clinic-settings/use-case/command/transition-service-price-status/transition-service-price-status.service"
import { UpdateServicePriceService } from "src/module/clinic-settings/use-case/command/update-service-price/update-service-price.service"
import { ListServicePricesService } from "src/module/clinic-settings/use-case/query/list-service-prices/list-service-prices.service"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { type TestPostgres, startTestPostgres } from "src/shared/db/pg-testcontainer"

function makeCtx(signal: AbortSignal): RequestContext {
	return { signal: signal, actor: null }
}

async function runSeedFile(connectionUri: string): Promise<void> {
	const client = postgres(connectionUri)
	try {
		await client.file(resolve(import.meta.dir, "../../../../db/service_categories/seed.sql"))
	} finally {
		await client.end()
	}
}

function readPgErrorInfo(error: unknown): { code: string | undefined; constraint: string | undefined } {
	const record = error as { code?: string; constraint_name?: string; constraint?: string }
	return {
		code: record.code,
		constraint: record.constraint_name ?? record.constraint,
	}
}

const realClock: Clock = { now: () => new Date() }

describe("PgServicePrices repositories (integration)", () => {
	let pg: TestPostgres
	let uow: KyselyUnitOfWork<ServicePriceUnitOfWorkRepos>
	let listService: ListServicePricesService
	let createService: CreateServicePriceService
	let updateService: UpdateServicePriceService
	let transitionService: TransitionServicePriceStatusService
	let catalogId: number
	let secondCatalogId: number

	beforeAll(async () => {
		pg = await startTestPostgres()
		uow = new KyselyUnitOfWork<ServicePriceUnitOfWorkRepos>(pg.db, (tx) => ({
			serviceCatalogs: new PgServiceCatalogsRepository(tx),
			servicePrices: new PgServicePricesRepository(tx),
		}))
		const readRepo = new PgServicePricesReadRepository(pg.db)
		listService = new ListServicePricesService(readRepo)
		createService = new CreateServicePriceService(uow, realClock)
		updateService = new UpdateServicePriceService(uow)
		transitionService = new TransitionServicePriceStatusService(uow, realClock)
	})

	afterAll(async () => {
		await pg.stop()
	})

	beforeEach(async () => {
		await pg.db.deleteFrom("service_prices").execute()
		await pg.db.deleteFrom("service_catalogs").execute()
		await pg.db.deleteFrom("service_categories").where("is_custom", "=", true).execute()
		await sql`DELETE FROM service_categories`.execute(pg.db)
		await runSeedFile(pg.connectionUri)

		const root = await pg.db.selectFrom("service_categories").select("id").orderBy("display_order", "asc").executeTakeFirstOrThrow()
		const c1 = await pg.db
			.insertInto("service_catalogs")
			.values({
				service_name: "Consultation",
				service_category_id: root.id,
				description: null,
				service_duration_minutes: 30,
				pre_buffer_minutes: 0,
				post_buffer_minutes: 0,
				requires_appointment: true,
				requires_veterinarian: true,
				is_taxable: false,
				status: "ACTIVE",
				display_order: 10,
			})
			.returning("id")
			.executeTakeFirstOrThrow()
		catalogId = Number(c1.id)

		const c2 = await pg.db
			.insertInto("service_catalogs")
			.values({
				service_name: "Vaccination",
				service_category_id: root.id,
				description: null,
				service_duration_minutes: 15,
				pre_buffer_minutes: 0,
				post_buffer_minutes: 0,
				requires_appointment: true,
				requires_veterinarian: true,
				is_taxable: false,
				status: "ACTIVE",
				display_order: 20,
			})
			.returning("id")
			.executeTakeFirstOrThrow()
		secondCatalogId = Number(c2.id)
	})

	describe("DDL constraints & foreign keys", () => {
		describe("Unhappy cases", () => {
			test("enforces CHECK constraints and ON DELETE RESTRICT (23001) on service_catalogs", async () => {
				const badCases: Array<{ unit_price: string; effective_from: Date; effective_to: Date | null; status: string; constraint: string }> = [
					{ unit_price: "-0.01", effective_from: new Date("2026-01-01T00:00:00Z"), effective_to: null, status: "ACTIVE", constraint: "chk_service_prices_unit_price" },
					{
						unit_price: "10.00",
						effective_from: new Date("2026-01-02T00:00:00Z"),
						effective_to: new Date("2026-01-02T00:00:00Z"),
						status: "ACTIVE",
						constraint: "chk_service_prices_effective_range",
					},
					{ unit_price: "10.00", effective_from: new Date("2026-01-01T00:00:00Z"), effective_to: null, status: "SCHEDULED", constraint: "chk_service_prices_status" },
				]

				for (const bad of badCases) {
					let caught: unknown = null
					try {
						await pg.db
							.insertInto("service_prices")
							.values({
								service_catalog_id: String(catalogId),
								unit_price: bad.unit_price,
								price_reason: null,
								effective_from: bad.effective_from,
								effective_to: bad.effective_to,
								status: bad.status,
							})
							.execute()
					} catch (e) {
						caught = e
					}
					expect(readPgErrorInfo(caught).constraint).toBe(bad.constraint)
				}

				await createService.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: catalogId,
					unitPrice: 100,
					effectiveFrom: "2026-01-01T00:00:00Z",
					effectiveTo: null,
					status: "DRAFT",
				})

				let deleteError: unknown = null
				try {
					await pg.db.deleteFrom("service_catalogs").where("id", "=", String(catalogId)).execute()
				} catch (e) {
					deleteError = e
				}
				expect(readPgErrorInfo(deleteError).code).toBe("23001")
			})
		})
	})

	describe("list, create, overlap auto-close, and handover", () => {
		describe("Happy cases", () => {
			test("orders by effective_from DESC, id DESC and supports service_catalog_id and status filters", async () => {
				const p1 = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 100,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: "2025-06-01T00:00:00Z",
						status: "ACTIVE",
					})
				)._unsafeUnwrap()
				const p2 = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 200.5,
						effectiveFrom: "2025-06-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()
				const p3 = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 250,
						effectiveFrom: "2025-06-01T00:00:00Z",
						effectiveTo: null,
						status: "DRAFT",
					})
				)._unsafeUnwrap()
				await createService.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: secondCatalogId,
					unitPrice: 500,
					effectiveFrom: "2026-01-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})

				const filtered = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: null }))._unsafeUnwrap()
				expect(filtered.map((p) => p.id)).toEqual([p3.id, p2.id, p1.id])
				expect(typeof filtered[1]?.unitPrice).toBe("number")
				expect(filtered[1]?.unitPrice).toBe(200.5)

				const activeOnly = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: "ACTIVE" }))._unsafeUnwrap()
				expect(activeOnly.map((p) => p.id)).toEqual([p2.id, p1.id])
			})

			test("auto-closes earlier active overlap to ENDED when <= NOW() and keeps ACTIVE for future handover", async () => {
				const initial = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 300,
						effectiveFrom: "2024-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				const replacement = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 350,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				const futureEffectiveFrom = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
				const scheduled = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 400,
						effectiveFrom: futureEffectiveFrom,
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				const all = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: null }))._unsafeUnwrap()
				const byId = new Map(all.map((p) => [p.id, p]))

				expect(byId.get(initial.id)?.status).toBe("ENDED")
				expect(byId.get(initial.id)?.effectiveTo).toBe("2025-01-01T00:00:00.000Z")

				expect(byId.get(replacement.id)?.status).toBe("ACTIVE")
				expect(byId.get(replacement.id)?.effectiveTo).toBe(scheduled.effectiveFrom)

				expect(byId.get(scheduled.id)?.status).toBe("ACTIVE")
				expect(byId.get(scheduled.id)?.effectiveTo).toBeNull()
			})
		})

		describe("Unhappy cases", () => {
			test("returns 404 for unknown catalog and rolls back on 409 overlap conflict", async () => {
				const missing = await createService.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: 999999,
					unitPrice: 100,
					effectiveFrom: "2025-01-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})
				expect(missing._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)

				await createService.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: catalogId,
					unitPrice: 300,
					effectiveFrom: "2025-01-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})

				const conflictNoAuto = await createService.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: catalogId,
					unitPrice: 350,
					effectiveFrom: "2025-06-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
					autoCloseActiveOverlap: false,
				})
				expect(conflictNoAuto._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)

				const conflictSameStart = await createService.execute(makeCtx(new AbortController().signal), {
					serviceCatalogId: catalogId,
					unitPrice: 350,
					effectiveFrom: "2025-01-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
					autoCloseActiveOverlap: true,
				})
				expect(conflictSameStart._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)

				const rows = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: null }))._unsafeUnwrap()
				expect(rows).toHaveLength(1)
				expect(rows[0]?.effectiveTo).toBeNull()
			})
		})
	})

	describe("PUT draft edit, PATCH status lifecycle, and updated_at preservation", () => {
		describe("Happy cases", () => {
			test("preserves updated_at on PUT and PATCH no-ops and advances it on real changes", async () => {
				const draft = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 250,
						priceReason: "Launch",
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: "2025-12-31T00:00:00Z",
						status: "DRAFT",
					})
				)._unsafeUnwrap()

				const beforeNoOpPut = await pg.db.selectFrom("service_prices").select("updated_at").where("id", "=", String(draft.id)).executeTakeFirstOrThrow()
				await Bun.sleep(15)
				await updateService.execute(makeCtx(new AbortController().signal), {
					id: draft.id,
					unitPrice: 250,
					priceReason: "  Launch  ",
					effectiveFrom: "2025-01-01T07:00:00+07:00",
					effectiveTo: "2025-12-31T07:00:00+07:00",
				})
				const afterNoOpPut = await pg.db.selectFrom("service_prices").select("updated_at").where("id", "=", String(draft.id)).executeTakeFirstOrThrow()
				expect(afterNoOpPut.updated_at.getTime()).toBe(beforeNoOpPut.updated_at.getTime())

				await Bun.sleep(15)
				await updateService.execute(makeCtx(new AbortController().signal), {
					id: draft.id,
					unitPrice: 275,
					priceReason: "Revised",
					effectiveFrom: "2025-01-01T00:00:00Z",
					effectiveTo: null,
				})
				const afterRealPut = await pg.db.selectFrom("service_prices").select("updated_at").where("id", "=", String(draft.id)).executeTakeFirstOrThrow()
				expect(afterRealPut.updated_at.getTime()).toBeGreaterThan(beforeNoOpPut.updated_at.getTime())

				const activateRes = await transitionService.execute(makeCtx(new AbortController().signal), { id: draft.id, status: "ACTIVE" })
				expect(activateRes.isOk()).toBe(true)

				const beforeNoOpPatch = await pg.db.selectFrom("service_prices").select("updated_at").where("id", "=", String(draft.id)).executeTakeFirstOrThrow()
				await Bun.sleep(15)
				const idemRes = await transitionService.execute(makeCtx(new AbortController().signal), { id: draft.id, status: "ACTIVE" })
				expect(idemRes.isOk()).toBe(true)
				const afterNoOpPatch = await pg.db.selectFrom("service_prices").select("updated_at").where("id", "=", String(draft.id)).executeTakeFirstOrThrow()
				expect(afterNoOpPatch.updated_at.getTime()).toBe(beforeNoOpPatch.updated_at.getTime())
			})

			test("preserves already-past effective_to when ending started ACTIVE price and cancels future ACTIVE price", async () => {
				const pastBounded = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 120,
						effectiveFrom: "2024-01-01T00:00:00Z",
						effectiveTo: "2024-06-01T00:00:00Z",
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: pastBounded.id, status: "ENDED" })).isOk()).toBe(true)
				const afterEnd = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: "ENDED" }))._unsafeUnwrap()
				expect(afterEnd[0]?.effectiveTo).toBe("2024-06-01T00:00:00.000Z")

				const futureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
				const futurePrice = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 150,
						effectiveFrom: futureStart,
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: futurePrice.id, status: "ENDED" }))._unsafeUnwrapErr()).toBeInstanceOf(
					DomainValidationError
				)
				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: futurePrice.id, status: "CANCELLED" })).isOk()).toBe(true)
			})

			test("closes open-ended and future effective_to to now when ending started ACTIVE price", async () => {
				const fixedNow = new Date("2025-06-01T12:00:00.000Z")
				const fixedTransitionService = new TransitionServicePriceStatusService(uow, { now: () => fixedNow })

				const openEnded = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 100,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				expect((await fixedTransitionService.execute(makeCtx(new AbortController().signal), { id: openEnded.id, status: "ENDED" })).isOk()).toBe(true)

				const futureBounded = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: secondCatalogId,
						unitPrice: 200,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: "2026-01-01T00:00:00Z",
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				expect((await fixedTransitionService.execute(makeCtx(new AbortController().signal), { id: futureBounded.id, status: "ENDED" })).isOk()).toBe(true)

				const row1 = await pg.db.selectFrom("service_prices").select(["status", "effective_to"]).where("id", "=", String(openEnded.id)).executeTakeFirstOrThrow()
				expect(row1.status).toBe("ENDED")
				expect(row1.effective_to?.toISOString()).toBe(fixedNow.toISOString())

				const row2 = await pg.db.selectFrom("service_prices").select(["status", "effective_to"]).where("id", "=", String(futureBounded.id)).executeTakeFirstOrThrow()
				expect(row2.status).toBe("ENDED")
				expect(row2.effective_to?.toISOString()).toBe(fixedNow.toISOString())
			})

			test("cancels DRAFT and started ACTIVE prices", async () => {
				const draft = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 100,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "DRAFT",
					})
				)._unsafeUnwrap()
				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: draft.id, status: "CANCELLED" })).isOk()).toBe(true)

				const startedActive = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 150,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()
				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: startedActive.id, status: "CANCELLED" })).isOk()).toBe(true)

				const cancelled = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: "CANCELLED" }))._unsafeUnwrap()
				expect(cancelled.map((p) => p.id).sort((a, b) => a - b)).toEqual([draft.id, startedActive.id].sort((a, b) => a - b))
			})
		})

		describe("Unhappy cases", () => {
			test("returns 422 when ACTIVE -> ENDED has effective_from === now without hitting DB CHECK constraint", async () => {
				const exactInstant = new Date("2025-06-01T12:00:00.000Z")
				const fixedTransitionService = new TransitionServicePriceStatusService(uow, { now: () => exactInstant })

				const price = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 200,
						effectiveFrom: exactInstant.toISOString(),
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				const res = await fixedTransitionService.execute(makeCtx(new AbortController().signal), { id: price.id, status: "ENDED" })
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)

				const row = await pg.db.selectFrom("service_prices").select(["status", "effective_to"]).where("id", "=", String(price.id)).executeTakeFirstOrThrow()
				expect(row.status).toBe("ACTIVE")
				expect(row.effective_to).toBeNull()
			})

			test("returns 409 for terminal transitions, PUT on non-DRAFT, and PATCH with autoCloseActiveOverlap false", async () => {
				const active = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 200,
						effectiveFrom: "2024-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					})
				)._unsafeUnwrap()

				const putOnActive = await updateService.execute(makeCtx(new AbortController().signal), {
					id: active.id,
					unitPrice: 250,
					priceReason: null,
					effectiveFrom: "2024-01-01T00:00:00Z",
					effectiveTo: null,
				})
				expect(putOnActive._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)

				const overlappingDraft = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 300,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "DRAFT",
					})
				)._unsafeUnwrap()

				const activateConflict = await transitionService.execute(makeCtx(new AbortController().signal), {
					id: overlappingDraft.id,
					status: "ACTIVE",
					autoCloseActiveOverlap: false,
				})
				expect(activateConflict._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)

				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: active.id, status: "ENDED" })).isOk()).toBe(true)
				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: active.id, status: "ACTIVE" }))._unsafeUnwrapErr()).toBeInstanceOf(
					ConflictError
				)
				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: active.id, status: "CANCELLED" }))._unsafeUnwrapErr()).toBeInstanceOf(
					ConflictError
				)

				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: overlappingDraft.id, status: "CANCELLED" })).isOk()).toBe(true)
				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: overlappingDraft.id, status: "ACTIVE" }))._unsafeUnwrapErr()).toBeInstanceOf(
					ConflictError
				)
				expect((await transitionService.execute(makeCtx(new AbortController().signal), { id: overlappingDraft.id, status: "ENDED" }))._unsafeUnwrapErr()).toBeInstanceOf(
					ConflictError
				)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when AbortSignal is already aborted", async () => {
				const controller = new AbortController()
				controller.abort()

				expect((await listService.execute(makeCtx(controller.signal), { serviceCatalogId: catalogId, status: null }))._unsafeUnwrapErr()).toBeInstanceOf(
					RequestAbortedError
				)
				expect(
					(
						await createService.execute(makeCtx(controller.signal), {
							serviceCatalogId: catalogId,
							unitPrice: 100,
							effectiveFrom: "2025-01-01T00:00:00Z",
							effectiveTo: null,
							status: "DRAFT",
						})
					)._unsafeUnwrapErr()
				).toBeInstanceOf(RequestAbortedError)
				expect(
					(
						await updateService.execute(makeCtx(controller.signal), {
							id: 1,
							unitPrice: 100,
							priceReason: null,
							effectiveFrom: "2025-01-01T00:00:00Z",
							effectiveTo: null,
						})
					)._unsafeUnwrapErr()
				).toBeInstanceOf(RequestAbortedError)
				expect((await transitionService.execute(makeCtx(controller.signal), { id: 1, status: "CANCELLED" }))._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
			})
		})
	})

	describe("concurrent FOR UPDATE serialization", () => {
		describe("Happy cases", () => {
			test("serializes concurrent ACTIVE creates on the same catalog with zero overlapping ACTIVE rows", async () => {
				const results = await Promise.all([
					createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 100,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
						autoCloseActiveOverlap: false,
					}),
					createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 200,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
						autoCloseActiveOverlap: false,
					}),
				])

				const okCount = results.filter((r) => r.isOk()).length
				const conflictCount = results.filter((r) => r.isErr() && r.error instanceof ConflictError).length
				expect(okCount).toBe(1)
				expect(conflictCount).toBe(1)

				const active = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: "ACTIVE" }))._unsafeUnwrap()
				expect(active).toHaveLength(1)
			})

			test("serializes concurrent POST ACTIVE and PATCH DRAFT -> ACTIVE with zero overlapping ACTIVE rows", async () => {
				const draft = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 300,
						effectiveFrom: "2025-06-01T00:00:00Z",
						effectiveTo: null,
						status: "DRAFT",
					})
				)._unsafeUnwrap()

				const results = await Promise.all([
					createService.execute(makeCtx(new AbortController().signal), {
						serviceCatalogId: catalogId,
						unitPrice: 200,
						effectiveFrom: "2025-01-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
						autoCloseActiveOverlap: true,
					}),
					transitionService.execute(makeCtx(new AbortController().signal), {
						id: draft.id,
						status: "ACTIVE",
						autoCloseActiveOverlap: true,
					}),
				])

				for (const res of results) {
					expect(res.isOk() || res.error instanceof ConflictError).toBe(true)
				}

				const active = (await listService.execute(makeCtx(new AbortController().signal), { serviceCatalogId: catalogId, status: "ACTIVE" }))._unsafeUnwrap()
				expect(active.length).toBeGreaterThanOrEqual(1)
				for (let i = 0; i < active.length; i++) {
					for (let j = i + 1; j < active.length; j++) {
						const a = active[i]
						const b = active[j]
						if (a === undefined || b === undefined) {
							continue
						}
						expect(
							doEffectiveRangesOverlap(
								new Date(a.effectiveFrom),
								a.effectiveTo === null ? null : new Date(a.effectiveTo),
								new Date(b.effectiveFrom),
								b.effectiveTo === null ? null : new Date(b.effectiveTo)
							)
						).toBe(false)
					}
				}
			})
		})
	})
})
