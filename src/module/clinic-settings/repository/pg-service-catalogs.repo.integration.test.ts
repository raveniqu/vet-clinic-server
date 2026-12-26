import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"
import { sql } from "kysely"
import postgres from "postgres"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-catalog.repo"
import { PgServiceCatalogsReadRepository } from "src/module/clinic-settings/repository/pg-service-catalogs-read.repo"
import { PgServiceCatalogsRepository } from "src/module/clinic-settings/repository/pg-service-catalogs.repo"
import { PgServiceCategoriesRepository } from "src/module/clinic-settings/repository/pg-service-categories.repo"
import { PgServicePricesRepository } from "src/module/clinic-settings/repository/pg-service-prices.repo"
import { CreateServiceCatalogService } from "src/module/clinic-settings/use-case/command/create-service-catalog/create-service-catalog.service"
import { UpdateServiceCatalogService } from "src/module/clinic-settings/use-case/command/update-service-catalog/update-service-catalog.service"
import { GetServiceCatalogService } from "src/module/clinic-settings/use-case/query/get-service-catalog/get-service-catalog.service"
import { ListServiceCatalogsService } from "src/module/clinic-settings/use-case/query/list-service-catalogs/list-service-catalogs.service"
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

describe("PgServiceCatalogs repositories (integration)", () => {
	let pg: TestPostgres
	let listService: ListServiceCatalogsService
	let getService: GetServiceCatalogService
	let createService: CreateServiceCatalogService
	let updateService: UpdateServiceCatalogService
	let rootCategoryId: number
	let secondRootCategoryId: number
	let activeCustomCategoryId: number
	let inactiveCustomCategoryId: number

	beforeAll(async () => {
		pg = await startTestPostgres()
		const uow = new KyselyUnitOfWork<ServiceCatalogUnitOfWorkRepos>(pg.db, (tx) => ({
			serviceCategories: new PgServiceCategoriesRepository(tx),
			serviceCatalogs: new PgServiceCatalogsRepository(tx),
			servicePrices: new PgServicePricesRepository(tx),
		}))
		const readRepo = new PgServiceCatalogsReadRepository(pg.db)
		listService = new ListServiceCatalogsService(readRepo)
		getService = new GetServiceCatalogService(readRepo)
		createService = new CreateServiceCatalogService(uow)
		updateService = new UpdateServiceCatalogService(uow)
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

		const roots = await pg.db.selectFrom("service_categories").select(["id", "code"]).orderBy("display_order", "asc").execute()
		const first = roots[0]
		const second = roots[1]
		if (first === undefined || second === undefined) {
			throw new Error("Expected seeded root categories")
		}
		rootCategoryId = Number(first.id)
		secondRootCategoryId = Number(second.id)

		const activeCustom = await pg.db
			.insertInto("service_categories")
			.values({
				code: null,
				name: "Active Sub",
				description: null,
				parent_category_id: String(rootCategoryId),
				is_custom: true,
				is_active: true,
				display_order: 1,
			})
			.returning("id")
			.executeTakeFirstOrThrow()
		activeCustomCategoryId = Number(activeCustom.id)

		const inactiveCustom = await pg.db
			.insertInto("service_categories")
			.values({
				code: null,
				name: "Inactive Sub",
				description: null,
				parent_category_id: String(rootCategoryId),
				is_custom: true,
				is_active: false,
				display_order: 2,
			})
			.returning("id")
			.executeTakeFirstOrThrow()
		inactiveCustomCategoryId = Number(inactiveCustom.id)
	})

	describe("DDL constraints & foreign keys", () => {
		describe("Unhappy cases", () => {
			test("CHECK constraints on service_catalogs enforce duration, buffers, status, and display_order", async () => {
				const base = {
					service_name: "Constraint Check",
					service_category_id: String(rootCategoryId),
					description: null,
					service_duration_minutes: 30,
					pre_buffer_minutes: 0,
					post_buffer_minutes: 0,
					requires_appointment: false,
					requires_veterinarian: false,
					is_taxable: false,
					status: "ACTIVE",
					display_order: 0,
				}

				const cases: Array<{ values: typeof base; constraint: string }> = [
					{ values: { ...base, service_duration_minutes: 0 }, constraint: "chk_service_catalogs_duration" },
					{ values: { ...base, service_duration_minutes: 481 }, constraint: "chk_service_catalogs_duration" },
					{ values: { ...base, pre_buffer_minutes: -1 }, constraint: "chk_service_catalogs_pre_buffer" },
					{ values: { ...base, pre_buffer_minutes: 121 }, constraint: "chk_service_catalogs_pre_buffer" },
					{ values: { ...base, post_buffer_minutes: -1 }, constraint: "chk_service_catalogs_post_buffer" },
					{ values: { ...base, post_buffer_minutes: 121 }, constraint: "chk_service_catalogs_post_buffer" },
					{ values: { ...base, status: "INVALID" }, constraint: "chk_service_catalogs_status" },
					{ values: { ...base, display_order: -1 }, constraint: "chk_service_catalogs_display_order" },
				]

				for (const item of cases) {
					let caught: unknown = null
					try {
						await pg.db.insertInto("service_catalogs").values(item.values).execute()
					} catch (e) {
						caught = e
					}
					expect(readPgErrorInfo(caught).constraint).toBe(item.constraint)
				}
			})

			test("CHECK constraints on service_prices and ON DELETE RESTRICT (23001) on service_catalogs", async () => {
				const inserted = await pg.db
					.insertInto("service_catalogs")
					.values({
						service_name: "Referenced Service",
						service_category_id: String(rootCategoryId),
						description: null,
						service_duration_minutes: 30,
						pre_buffer_minutes: 0,
						post_buffer_minutes: 0,
						requires_appointment: false,
						requires_veterinarian: false,
						is_taxable: false,
						status: "ACTIVE",
						display_order: 0,
					})
					.returning("id")
					.executeTakeFirstOrThrow()

				const badPrices: Array<{ unit_price: string; effective_from: Date; effective_to: Date | null; status: string; constraint: string }> = [
					{ unit_price: "-1.00", effective_from: new Date("2026-01-01T00:00:00Z"), effective_to: null, status: "ACTIVE", constraint: "chk_service_prices_unit_price" },
					{
						unit_price: "10.00",
						effective_from: new Date("2026-01-02T00:00:00Z"),
						effective_to: new Date("2026-01-01T00:00:00Z"),
						status: "ACTIVE",
						constraint: "chk_service_prices_effective_range",
					},
					{ unit_price: "10.00", effective_from: new Date("2026-01-01T00:00:00Z"), effective_to: null, status: "SCHEDULED", constraint: "chk_service_prices_status" },
				]

				for (const bad of badPrices) {
					let caught: unknown = null
					try {
						await pg.db
							.insertInto("service_prices")
							.values({
								service_catalog_id: inserted.id,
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

				await pg.db
					.insertInto("service_prices")
					.values({
						service_catalog_id: inserted.id,
						unit_price: "100.00",
						price_reason: null,
						effective_from: new Date("2026-01-01T00:00:00Z"),
						effective_to: null,
						status: "DRAFT",
					})
					.execute()

				let deleteError: unknown = null
				try {
					await pg.db.deleteFrom("service_catalogs").where("id", "=", inserted.id).execute()
				} catch (e) {
					deleteError = e
				}
				expect(readPgErrorInfo(deleteError).code).toBe("23001")
			})
		})
	})

	describe("create & atomic initial pricing", () => {
		describe("Happy cases", () => {
			test("persists catalog and initial price atomically and returns unit_price as JSON number", async () => {
				const res = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "  General Checkup  ",
					serviceCategoryId: rootCategoryId,
					description: "   ",
					serviceDurationMinutes: 30,
					preBufferMinutes: 5,
					postBufferMinutes: 10,
					requiresAppointment: true,
					requiresVeterinarian: true,
					isTaxable: true,
					status: "ACTIVE",
					displayOrder: 10,
					initialPrice: {
						unitPrice: 450.5,
						effectiveFrom: "2026-01-01T07:00:00+07:00",
						effectiveTo: null,
						status: "DRAFT",
						priceReason: "   ",
					},
				})
				expect(res.isOk()).toBe(true)
				const created = res._unsafeUnwrap()
				expect(created.serviceName).toBe("General Checkup")
				expect(created.categoryCode).toBe("CONSULTATION")
				expect(created.description).toBeNull()
				expect(created.status).toBe("ACTIVE")
				expect(typeof created.initialPrice.unitPrice).toBe("number")
				expect(created.initialPrice.unitPrice).toBe(450.5)
				expect(created.initialPrice.priceReason).toBeNull()
				expect(created.initialPrice.effectiveFrom).toBe("2026-01-01T00:00:00.000Z")
				expect(created.initialPrice.status).toBe("DRAFT")

				const dbPrices = await pg.db.selectFrom("service_prices").select(["unit_price", "status"]).execute()
				expect(dbPrices).toHaveLength(1)
				expect(dbPrices[0]?.unit_price).toBe("450.50")
			})

			test("allows same service name in different categories", async () => {
				const first = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "Shared Name",
					serviceCategoryId: rootCategoryId,
					serviceDurationMinutes: 20,
					initialPrice: { unitPrice: 0, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				const second = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "shared name",
					serviceCategoryId: secondRootCategoryId,
					serviceDurationMinutes: 20,
					initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				expect(first.isOk()).toBe(true)
				expect(second.isOk()).toBe(true)
				expect(first._unsafeUnwrap().initialPrice.unitPrice).toBe(0)
			})
		})

		describe("Unhappy cases", () => {
			test("maps uq_service_catalogs_category_name_lower to ConflictError across all statuses including DISCONTINUED", async () => {
				const first = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "Vaccine A",
					serviceCategoryId: rootCategoryId,
					serviceDurationMinutes: 15,
					status: "DISCONTINUED",
					initialPrice: { unitPrice: 200, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				expect(first.isOk()).toBe(true)

				const dup = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "vaccine a",
					serviceCategoryId: rootCategoryId,
					serviceDurationMinutes: 15,
					status: "ACTIVE",
					initialPrice: { unitPrice: 250, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				expect(dup.isErr()).toBe(true)
				expect(dup._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(dup._unsafeUnwrapErr().message).toBe("A service catalog with this name already exists in this category.")
			})

			test("rejects missing category with NotFoundError and inactive category with DomainValidationError", async () => {
				const missing = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "Missing Cat",
					serviceCategoryId: 999999,
					serviceDurationMinutes: 15,
					initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				expect(missing._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)

				const inactive = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "Inactive Cat",
					serviceCategoryId: inactiveCustomCategoryId,
					serviceDurationMinutes: 15,
					initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				expect(inactive._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(inactive._unsafeUnwrapErr().message).toBe("Service category must be active.")
			})
		})

		describe("Exception cases", () => {
			test("rolls back service_catalogs row atomically when initial_price insert fails", async () => {
				const failingUow = new KyselyUnitOfWork<ServiceCatalogUnitOfWorkRepos>(pg.db, (tx) => ({
					serviceCategories: new PgServiceCategoriesRepository(tx),
					serviceCatalogs: new PgServiceCatalogsRepository(tx),
					servicePrices: {
						async create(_ctx, serviceCatalogId) {
							// Trigger a real PG CHECK violation inside the same transaction.
							await tx
								.insertInto("service_prices")
								.values({
									service_catalog_id: String(serviceCatalogId),
									unit_price: "-10.00",
									price_reason: null,
									effective_from: new Date("2026-01-01T00:00:00Z"),
									effective_to: null,
									status: "ACTIVE",
								})
								.execute()
							throw new Error("unreachable")
						},
					},
				}))

				const failingService = new CreateServiceCatalogService(failingUow)
				const res = await failingService.execute(makeCtx(new AbortController().signal), {
					serviceName: "Should Rollback",
					serviceCategoryId: rootCategoryId,
					serviceDurationMinutes: 30,
					initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				expect(res.isErr()).toBe(true)
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)

				const remaining = await pg.db.selectFrom("service_catalogs").select("id").execute()
				expect(remaining).toHaveLength(0)
				const remainingPrices = await pg.db.selectFrom("service_prices").select("id").execute()
				expect(remainingPrices).toHaveLength(0)
			})

			test("maps unknown 23505 constraint to UnexpectedError instead of ConflictError", async () => {
				await sql`CREATE UNIQUE INDEX uq_tmp_service_catalogs_display_order ON service_catalogs (display_order)`.execute(pg.db)
				try {
					const first = await createService.execute(makeCtx(new AbortController().signal), {
						serviceName: "First",
						serviceCategoryId: rootCategoryId,
						serviceDurationMinutes: 15,
						displayOrder: 77,
						initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
					})
					expect(first.isOk()).toBe(true)

					const second = await createService.execute(makeCtx(new AbortController().signal), {
						serviceName: "Second",
						serviceCategoryId: secondRootCategoryId,
						serviceDurationMinutes: 15,
						displayOrder: 77,
						initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
					})
					expect(second.isErr()).toBe(true)
					expect(second._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
				} finally {
					await sql`DROP INDEX IF EXISTS uq_tmp_service_catalogs_display_order`.execute(pg.db)
				}
			})

			test("returns RequestAbortedError when signal is aborted", async () => {
				const controller = new AbortController()
				controller.abort()
				const res = await listService.execute(makeCtx(controller.signal), { categoryId: null, status: null })
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(RequestAbortedError)
			})
		})
	})

	describe("list, findById & update", () => {
		describe("Happy cases", () => {
			test("orders by display_order ASC, id ASC, filters by category_id and status, and maps category_code", async () => {
				const a = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "B Service",
					serviceCategoryId: rootCategoryId,
					serviceDurationMinutes: 30,
					displayOrder: 20,
					status: "ACTIVE",
					initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})
				const b = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "A Service",
					serviceCategoryId: activeCustomCategoryId,
					serviceDurationMinutes: 30,
					displayOrder: 10,
					status: "DRAFT",
					initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "DRAFT" },
				})
				const c = await createService.execute(makeCtx(new AbortController().signal), {
					serviceName: "C Service",
					serviceCategoryId: rootCategoryId,
					serviceDurationMinutes: 30,
					displayOrder: 10,
					status: "ACTIVE",
					initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
				})

				const all = await listService.execute(makeCtx(new AbortController().signal), { categoryId: null, status: null })
				expect(all._unsafeUnwrap().map((r) => r.id)).toEqual([b._unsafeUnwrap().id, c._unsafeUnwrap().id, a._unsafeUnwrap().id])
				expect(all._unsafeUnwrap()[0]?.categoryCode).toBeNull()
				expect(all._unsafeUnwrap()[1]?.categoryCode).toBe("CONSULTATION")

				const byCat = await listService.execute(makeCtx(new AbortController().signal), { categoryId: rootCategoryId, status: null })
				expect(byCat._unsafeUnwrap().map((r) => r.id)).toEqual([c._unsafeUnwrap().id, a._unsafeUnwrap().id])

				const byStatus = await listService.execute(makeCtx(new AbortController().signal), { categoryId: null, status: "DRAFT" })
				expect(byStatus._unsafeUnwrap().map((r) => r.id)).toEqual([b._unsafeUnwrap().id])

				const found = await getService.execute(makeCtx(new AbortController().signal), { id: b._unsafeUnwrap().id })
				expect(found._unsafeUnwrap().categoryCode).toBeNull()

				const missing = await getService.execute(makeCtx(new AbortController().signal), { id: 999999 })
				expect(missing._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
			})

			test("preserves updated_at on no-op update, advances updated_at on real edit, and permits saving on retained inactive category", async () => {
				const inserted = await pg.db
					.insertInto("service_catalogs")
					.values({
						service_name: "Legacy Service",
						service_category_id: String(inactiveCustomCategoryId),
						description: "Keep me",
						service_duration_minutes: 30,
						pre_buffer_minutes: 0,
						post_buffer_minutes: 0,
						requires_appointment: true,
						requires_veterinarian: false,
						is_taxable: true,
						status: "ACTIVE",
						display_order: 5,
					})
					.returning(["id", "updated_at"])
					.executeTakeFirstOrThrow()
				const id = Number(inserted.id)
				const initialUpdatedAt = inserted.updated_at.toISOString()

				await Bun.sleep(15)
				const noopRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: id,
					serviceName: "Legacy Service",
					serviceCategoryId: inactiveCustomCategoryId,
					description: "Keep me",
					serviceDurationMinutes: 30,
					preBufferMinutes: 0,
					postBufferMinutes: 0,
					requiresAppointment: true,
					requiresVeterinarian: false,
					isTaxable: true,
					status: "ACTIVE",
					displayOrder: 5,
				})
				expect(noopRes.isOk()).toBe(true)
				const afterNoop = await getService.execute(makeCtx(new AbortController().signal), { id: id })
				expect(afterNoop._unsafeUnwrap().updatedAt).toBe(initialUpdatedAt)

				await Bun.sleep(15)
				const editRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: id,
					serviceName: "Legacy Service Renamed",
					serviceCategoryId: inactiveCustomCategoryId,
					description: "Updated",
					serviceDurationMinutes: 45,
					preBufferMinutes: 5,
					postBufferMinutes: 5,
					requiresAppointment: true,
					requiresVeterinarian: true,
					isTaxable: false,
					status: "DISCONTINUED",
					displayOrder: 8,
				})
				expect(editRes.isOk()).toBe(true)
				const afterEdit = await getService.execute(makeCtx(new AbortController().signal), { id: id })
				expect(afterEdit._unsafeUnwrap().status).toBe("DISCONTINUED")
				expect(afterEdit._unsafeUnwrap().updatedAt > initialUpdatedAt).toBe(true)

				const reactivateRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: id,
					serviceName: "Legacy Service Renamed",
					serviceCategoryId: activeCustomCategoryId,
					description: "Updated",
					serviceDurationMinutes: 45,
					preBufferMinutes: 5,
					postBufferMinutes: 5,
					requiresAppointment: true,
					requiresVeterinarian: true,
					isTaxable: false,
					status: "ACTIVE",
					displayOrder: 8,
				})
				expect(reactivateRes.isOk()).toBe(true)
				expect((await getService.execute(makeCtx(new AbortController().signal), { id: id }))._unsafeUnwrap().serviceCategoryId).toBe(activeCustomCategoryId)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects moving catalog to inactive category and duplicate name on update", async () => {
				const first = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceName: "Alpha",
						serviceCategoryId: rootCategoryId,
						serviceDurationMinutes: 30,
						initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
					})
				)._unsafeUnwrap()
				const second = (
					await createService.execute(makeCtx(new AbortController().signal), {
						serviceName: "Beta",
						serviceCategoryId: rootCategoryId,
						serviceDurationMinutes: 30,
						initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
					})
				)._unsafeUnwrap()

				const moveInactive = await updateService.execute(makeCtx(new AbortController().signal), {
					id: first.id,
					serviceName: "Alpha",
					serviceCategoryId: inactiveCustomCategoryId,
					description: null,
					serviceDurationMinutes: 30,
					preBufferMinutes: 0,
					postBufferMinutes: 0,
					requiresAppointment: false,
					requiresVeterinarian: false,
					isTaxable: false,
					status: "ACTIVE",
					displayOrder: 0,
				})
				expect(moveInactive._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)

				const dupUpdate = await updateService.execute(makeCtx(new AbortController().signal), {
					id: second.id,
					serviceName: "alpha",
					serviceCategoryId: rootCategoryId,
					description: null,
					serviceDurationMinutes: 30,
					preBufferMinutes: 0,
					postBufferMinutes: 0,
					requiresAppointment: false,
					requiresVeterinarian: false,
					isTaxable: false,
					status: "ACTIVE",
					displayOrder: 0,
				})
				expect(dupUpdate._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
			})
		})
	})
})
