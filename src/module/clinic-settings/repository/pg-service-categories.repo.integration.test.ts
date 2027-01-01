import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"
import { type Transaction, sql } from "kysely"
import postgres from "postgres"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-catalog.repo"
import type { ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"
import { PgServiceCatalogsRepository } from "src/module/clinic-settings/repository/pg-service-catalogs.repo"
import { PgServiceCategoriesReadRepository } from "src/module/clinic-settings/repository/pg-service-categories-read.repo"
import { PgServiceCategoriesRepository } from "src/module/clinic-settings/repository/pg-service-categories.repo"
import { PgServicePricesRepository } from "src/module/clinic-settings/repository/pg-service-prices.repo"
import { CreateServiceCatalogService } from "src/module/clinic-settings/use-case/command/create-service-catalog/create-service-catalog.service"
import { CreateServiceCategoryService } from "src/module/clinic-settings/use-case/command/create-service-category/create-service-category.service"
import { DeleteServiceCategoryService } from "src/module/clinic-settings/use-case/command/delete-service-category/delete-service-category.service"
import { ReorderServiceCategoriesService } from "src/module/clinic-settings/use-case/command/reorder-service-categories/reorder-service-categories.service"
import { UpdateServiceCategoryService } from "src/module/clinic-settings/use-case/command/update-service-category/update-service-category.service"
import { ListServiceCategoriesService } from "src/module/clinic-settings/use-case/query/list-service-categories/list-service-categories.service"
import type { DB } from "src/shared/db/generated/db"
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

const EXPECTED_STANDARD_CODES = [
	"CONSULTATION",
	"HEALTH_CHECK",
	"VACCINATION",
	"MEDICAL_TREATMENT",
	"SURGERY",
	"DENTAL",
	"LABORATORY",
	"DIAGNOSTIC_IMAGING",
	"PREVENTIVE_CARE",
	"WOUND_CARE",
	"OTHER_SERVICES",
]

describe("PgServiceCategories repositories (integration)", () => {
	let pg: TestPostgres
	let listService: ListServiceCategoriesService
	let createService: CreateServiceCategoryService
	let updateService: UpdateServiceCategoryService
	let reorderService: ReorderServiceCategoriesService
	let deleteService: DeleteServiceCategoryService

	beforeAll(async () => {
		pg = await startTestPostgres()
		const uow = new KyselyUnitOfWork<ServiceCategoryUnitOfWorkRepos>(pg.db, (tx) => ({
			serviceCategories: new PgServiceCategoriesRepository(tx),
		}))
		listService = new ListServiceCategoriesService(new PgServiceCategoriesReadRepository(pg.db))
		createService = new CreateServiceCategoryService(uow)
		updateService = new UpdateServiceCategoryService(uow)
		reorderService = new ReorderServiceCategoriesService(uow)
		deleteService = new DeleteServiceCategoryService(uow)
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
	})

	describe("DDL constraints & seed", () => {
		describe("Happy cases", () => {
			test("seed.sql is idempotent with 11 standard roots (display_order 10..110) and preserves clinic edits on re-run", async () => {
				const first = await listService.execute(makeCtx(new AbortController().signal))
				expect(first.isOk()).toBe(true)
				if (first.isErr()) {
					return
				}

				expect(first.value).toHaveLength(11)
				expect(first.value.map((r) => r.code)).toEqual(EXPECTED_STANDARD_CODES)
				expect(first.value.map((r) => r.displayOrder)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110])
				for (const row of first.value) {
					expect(typeof row.id).toBe("number")
					expect(row.isCustom).toBe(false)
					expect(row.parentCategoryId).toBeNull()
					expect(row.subcategories).toEqual([])
				}

				const consultation = first.value[0]
				if (consultation === undefined) {
					throw new Error("Expected seeded CONSULTATION row")
				}

				await sql`UPDATE service_categories SET name = 'ชื่อคลินิกกำหนดเอง', display_order = 15 WHERE id = ${String(consultation.id)}`.execute(pg.db)
				await runSeedFile(pg.connectionUri)

				const after = await listService.execute(makeCtx(new AbortController().signal))
				expect(after.isOk()).toBe(true)
				if (after.isErr()) {
					return
				}
				expect(after.value).toHaveLength(11)
				const reloaded = after.value.find((r) => r.id === consultation.id)
				expect(reloaded?.name).toBe("ชื่อคลินิกกำหนดเอง")
				expect(reloaded?.displayOrder).toBe(15)
			})
		})

		describe("Unhappy cases", () => {
			test("uq_service_categories_code rejects duplicate non-null code and maps to UnexpectedError in repo", async () => {
				const uow = new KyselyUnitOfWork<ServiceCategoryUnitOfWorkRepos>(pg.db, (tx) => ({
					serviceCategories: new PgServiceCategoriesRepository(tx),
				}))

				let pgError: unknown = null
				try {
					await pg.db
						.insertInto("service_categories")
						.values({
							code: "CONSULTATION",
							name: "ชื่อไม่ซ้ำ",
							description: null,
							parent_category_id: null,
							is_custom: false,
							display_order: 5,
						})
						.execute()
				} catch (e) {
					pgError = e
				}

				expect(pgError).not.toBeNull()
				expect(readPgErrorInfo(pgError)).toEqual({ code: "23505", constraint: "uq_service_categories_code" })

				// Verify uq_service_categories_code is NOT allowlisted to 409 Conflict
				const res = await uow.run(async () => {
					const errFromCode = new PgServiceCategoriesRepository({
						insertInto() {
							return {
								values() {
									return {
										returning() {
											return {
												executeTakeFirst() {
													return Promise.reject({ code: "23505", constraint_name: "uq_service_categories_code" })
												},
											}
										},
									}
								},
							}
						},
					} as unknown as Transaction<DB>).create(makeCtx(new AbortController().signal), {
						name: "X",
						description: null,
						parentCategoryId: 1,
						isCustom: true,
						displayOrder: 0,
					})
					return errFromCode
				})
				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(UnexpectedError)
				}
			})

			test("uq_service_categories_name_lower rejects case-insensitive duplicate name", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded row")
				}
				const rootId = seeded.value[0].id

				const first = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Skin Care Clinic",
					parentCategoryId: rootId,
				})
				expect(first.isOk()).toBe(true)

				const dup = await createService.execute(makeCtx(new AbortController().signal), {
					name: "skin care clinic",
					parentCategoryId: rootId,
				})
				expect(dup.isErr()).toBe(true)
				if (dup.isErr()) {
					expect(dup.error).toBeInstanceOf(ConflictError)
					expect(dup.error.message).toBe("A service category with this name already exists.")
				}
			})

			test("chk_service_categories_no_self_parent rejects parent_category_id = id", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded row")
				}
				const created = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Self Check",
					parentCategoryId: seeded.value[0].id,
				})
				if (created.isErr()) {
					throw created.error
				}

				let pgError: unknown = null
				try {
					await sql`UPDATE service_categories SET parent_category_id = id WHERE id = ${String(created.value.id)}`.execute(pg.db)
				} catch (e) {
					pgError = e
				}

				expect(pgError).not.toBeNull()
				expect(readPgErrorInfo(pgError)).toEqual({ code: "23514", constraint: "chk_service_categories_no_self_parent" })
			})

			test("chk_service_categories_display_order rejects negative display_order", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded row")
				}

				let pgError: unknown = null
				try {
					await pg.db
						.insertInto("service_categories")
						.values({
							code: null,
							name: "Negative Order",
							description: null,
							parent_category_id: String(seeded.value[0].id),
							is_custom: true,
							display_order: -1,
						})
						.execute()
				} catch (e) {
					pgError = e
				}

				expect(pgError).not.toBeNull()
				expect(readPgErrorInfo(pgError)).toEqual({ code: "23514", constraint: "chk_service_categories_display_order" })
			})

			test("chk_service_categories_standard_vs_custom rejects invalid standard and custom combinations", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded row")
				}
				const rootId = String(seeded.value[0].id)

				const invalidRows = [
					// custom missing parent
					{ code: null, name: "Bad1", description: null, parent_category_id: null, is_custom: true, display_order: 0 },
					// custom with code
					{ code: "CUSTOM_CODE", name: "Bad2", description: null, parent_category_id: rootId, is_custom: true, display_order: 0 },
					// standard with unknown code
					{ code: "BAD_CODE", name: "Bad3", description: null, parent_category_id: null, is_custom: false, display_order: 0 },
					// standard with parent
					{ code: "CONSULTATION", name: "Bad4", description: null, parent_category_id: rootId, is_custom: false, display_order: 0 },
				]

				for (const row of invalidRows) {
					let pgError: unknown = null
					try {
						await pg.db.insertInto("service_categories").values(row).execute()
					} catch (e) {
						pgError = e
					}
					expect(pgError).not.toBeNull()
					expect(readPgErrorInfo(pgError)).toEqual({ code: "23514", constraint: "chk_service_categories_standard_vs_custom" })
				}
			})

			test("ON DELETE RESTRICT prevents deleting a root with custom child or category referenced by service_catalogs", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded row")
				}
				const rootId = seeded.value[0].id

				const child = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Child Subcategory",
					parentCategoryId: rootId,
				})
				if (child.isErr()) {
					throw child.error
				}

				let rootDeleteError: unknown = null
				try {
					await pg.db.deleteFrom("service_categories").where("id", "=", String(rootId)).execute()
				} catch (e) {
					rootDeleteError = e
				}
				expect(readPgErrorInfo(rootDeleteError).code).toBe("23001")

				await pg.db
					.insertInto("service_catalogs")
					.values({
						service_name: "Test Service",
						service_category_id: String(child.value.id),
						description: null,
						service_duration_minutes: 30,
						pre_buffer_minutes: 0,
						post_buffer_minutes: 0,
						requires_appointment: true,
						requires_veterinarian: true,
						is_taxable: true,
						status: "ACTIVE",
					})
					.execute()

				let childDeleteError: unknown = null
				try {
					await pg.db.deleteFrom("service_categories").where("id", "=", String(child.value.id)).execute()
				} catch (e) {
					childDeleteError = e
				}
				expect(readPgErrorInfo(childDeleteError).code).toBe("23001")
			})
		})
	})

	describe("Service Categories CQRS round-trip", () => {
		describe("Happy cases", () => {
			test("returns nested 2-level tree, auto-appends on create & reparent, reorders roots and subcategories, preserves updated_at on no-op, and handles concurrent create+reorder", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined || seeded.value[1] === undefined) {
					throw new Error("Expected seeded rows")
				}
				const roots = seeded.value
				const root1 = roots[0]
				const root2 = roots[1]
				if (root1 === undefined || root2 === undefined) {
					throw new Error("Expected seeded roots")
				}

				const childA = await createService.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					description: "  ตรวจผิวหนัง  ",
					parentCategoryId: root1.id,
				})
				expect(childA.isOk()).toBe(true)
				if (childA.isErr()) {
					return
				}
				expect(childA.value.code).toBeNull()
				expect(childA.value.isCustom).toBe(true)
				expect(childA.value.description).toBe("ตรวจผิวหนัง")
				expect(childA.value.displayOrder).toBe(10)

				const childB = await createService.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกยกเลิก",
					description: "   ",
					parentCategoryId: root1.id,
				})
				expect(childB.isOk()).toBe(true)
				if (childB.isErr()) {
					return
				}
				expect(childB.value.description).toBeNull()
				expect(childB.value.displayOrder).toBe(20)

				const tree = await listService.execute(makeCtx(new AbortController().signal))
				expect(tree.isOk()).toBe(true)
				if (tree.isOk()) {
					expect(tree.value).toHaveLength(11)
					expect(tree.value.find((r) => r.id === root1.id)?.subcategories.map((c) => c.id)).toEqual([childA.value.id, childB.value.id])
					expect(tree.value.find((r) => r.id === root2.id)?.subcategories).toEqual([])
				}

				// No-op update preserves updated_at and displayOrder
				await sql`UPDATE service_categories SET updated_at = '2025-01-01T00:00:00.000Z' WHERE id = ${String(childA.value.id)}`.execute(pg.db)
				const noopRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: childA.value.id,
					name: "  คลินิกโรคผิวหนัง  ",
					description: "ตรวจผิวหนัง",
					parentCategoryId: root1.id,
				})
				expect(noopRes.isOk()).toBe(true)
				const afterNoop = await listService.execute(makeCtx(new AbortController().signal))
				const noopUpdatedAt = afterNoop.isOk() ? afterNoop.value.find((r) => r.id === root1.id)?.subcategories.find((c) => c.id === childA.value.id)?.updatedAt : undefined
				expect(noopUpdatedAt).toBe("2025-01-01T00:00:00.000Z")

				// Reorder subcategories: [B, A] -> B=10, A=20
				const subReorder = await reorderService.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: root1.id,
					sortedIds: [childB.value.id, childA.value.id],
				})
				expect(subReorder.isOk()).toBe(true)

				// Reorder roots: swap first two, leave others untouched -> untouched preserve updated_at
				await sql`UPDATE service_categories SET updated_at = '2025-01-02T00:00:00.000Z' WHERE parent_category_id IS NULL`.execute(pg.db)
				const swappedRootIds = [root2.id, root1.id, ...roots.slice(2).map((r) => r.id)]
				const rootReorder = await reorderService.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: null,
					sortedIds: swappedRootIds,
				})
				expect(rootReorder.isOk()).toBe(true)

				const afterRootReorder = await listService.execute(makeCtx(new AbortController().signal))
				if (afterRootReorder.isErr()) {
					throw afterRootReorder.error
				}
				expect(afterRootReorder.value.map((r) => r.id)).toEqual(swappedRootIds)
				const r1After = afterRootReorder.value.find((r) => r.id === root1.id)
				const r2After = afterRootReorder.value.find((r) => r.id === root2.id)
				const r3After = afterRootReorder.value.find((r) => r.id === roots[2]?.id)
				expect(r1After?.subcategories.map((c) => c.id)).toEqual([childB.value.id, childA.value.id])
				expect(r2After?.displayOrder).toBe(10)
				expect(r1After?.displayOrder).toBe(20)
				expect(r2After?.updatedAt).not.toBe("2025-01-02T00:00:00.000Z")
				expect(r1After?.updatedAt).not.toBe("2025-01-02T00:00:00.000Z")
				expect(r3After?.updatedAt).toBe("2025-01-02T00:00:00.000Z")

				// No-op reorder preserves all updated_at
				await sql`UPDATE service_categories SET updated_at = '2025-01-03T00:00:00.000Z' WHERE parent_category_id IS NULL`.execute(pg.db)
				const noopReorder = await reorderService.execute(makeCtx(new AbortController().signal), {
					parentCategoryId: null,
					sortedIds: swappedRootIds,
				})
				expect(noopReorder.isOk()).toBe(true)
				const afterNoopReorder = await listService.execute(makeCtx(new AbortController().signal))
				if (afterNoopReorder.isOk()) {
					for (const r of afterNoopReorder.value) {
						expect(r.updatedAt).toBe("2025-01-03T00:00:00.000Z")
					}
				}

				// Reparent childA to root2 (empty) -> auto-appends to displayOrder 10
				const reparentRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: childA.value.id,
					name: "คลินิกผิวหนังและขน",
					description: null,
					parentCategoryId: root2.id,
				})
				expect(reparentRes.isOk()).toBe(true)
				const afterReparent = await listService.execute(makeCtx(new AbortController().signal))
				const moved = afterReparent.isOk() ? afterReparent.value.find((r) => r.id === root2.id)?.subcategories.find((c) => c.id === childA.value.id) : undefined
				expect(moved?.parentCategoryId).toBe(root2.id)
				expect(moved?.displayOrder).toBe(10)

				// Concurrent create + create under root2 produces distinct spaced displayOrder values (20, 30)
				const [c1, c2] = await Promise.all([
					createService.execute(makeCtx(new AbortController().signal), {
						name: "คลินิกหัวใจ",
						parentCategoryId: root2.id,
					}),
					createService.execute(makeCtx(new AbortController().signal), {
						name: "คลินิกประสาท",
						parentCategoryId: root2.id,
					}),
				])
				expect(c1.isOk() && c2.isOk()).toBe(true)
				if (c1.isOk() && c2.isOk()) {
					expect([c1.value.displayOrder, c2.value.displayOrder].sort((a, b) => a - b)).toEqual([20, 30])
				}

				// Concurrent create + reorder under root1 is deadlock-free and yields consistent state
				const [concurrentCreate, concurrentReorder] = await Promise.all([
					createService.execute(makeCtx(new AbortController().signal), {
						name: "คลินิกกระดูก",
						parentCategoryId: root1.id,
					}),
					reorderService.execute(makeCtx(new AbortController().signal), {
						parentCategoryId: root1.id,
						sortedIds: [childB.value.id],
					}),
				])
				expect(concurrentCreate.isOk()).toBe(true)
				if (concurrentCreate.isOk()) {
					const root1After = await listService.execute(makeCtx(new AbortController().signal))
					if (root1After.isOk()) {
						const orders = (root1After.value.find((r) => r.id === root1.id)?.subcategories ?? []).map((r) => r.displayOrder)
						expect(new Set(orders).size).toBe(2)
					}
					if (concurrentReorder.isErr()) {
						expect(concurrentReorder.error).toBeInstanceOf(DomainValidationError)
					}
				}
			})

			test("deletes unreferenced custom subcategory and preserves sibling display_order gaps", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded rows")
				}
				const rootId = seeded.value[0].id

				const c1 = (await createService.execute(makeCtx(new AbortController().signal), { name: "Sub 1", parentCategoryId: rootId }))._unsafeUnwrap()
				const c2 = (await createService.execute(makeCtx(new AbortController().signal), { name: "Sub 2", parentCategoryId: rootId }))._unsafeUnwrap()
				const c3 = (await createService.execute(makeCtx(new AbortController().signal), { name: "Sub 3", parentCategoryId: rootId }))._unsafeUnwrap()

				const delRes = await deleteService.execute(makeCtx(new AbortController().signal), { id: c2.id })
				expect(delRes.isOk()).toBe(true)

				const after = (await listService.execute(makeCtx(new AbortController().signal)))._unsafeUnwrap()
				const subs = after.find((r) => r.id === rootId)?.subcategories ?? []
				expect(subs.map((s) => ({ id: s.id, displayOrder: s.displayOrder }))).toEqual([
					{ id: c1.id, displayOrder: 10 },
					{ id: c3.id, displayOrder: 30 },
				])

				// Equal display_order tie-breaks by id ASC at subcategory level
				await sql`UPDATE service_categories SET display_order = 10 WHERE id IN (${String(c1.id)}, ${String(c3.id)})`.execute(pg.db)
				const tied = (await listService.execute(makeCtx(new AbortController().signal)))._unsafeUnwrap()
				expect(tied.find((r) => r.id === rootId)?.subcategories.map((s) => s.id)).toEqual([c1.id, c3.id].sort((a, b) => a - b))
			})

			test("serializes concurrent DELETE with POST /service-catalogs and PATCH /reorder without deadlocks", async () => {
				const seeded = (await listService.execute(makeCtx(new AbortController().signal)))._unsafeUnwrap()
				const root = seeded[0]
				if (root === undefined) {
					throw new Error("Expected seeded root")
				}

				const subForCatalogRace = (await createService.execute(makeCtx(new AbortController().signal), { name: "Race Catalog", parentCategoryId: root.id }))._unsafeUnwrap()
				const catalogUow = new KyselyUnitOfWork<ServiceCatalogUnitOfWorkRepos>(pg.db, (tx) => ({
					serviceCategories: new PgServiceCategoriesRepository(tx),
					serviceCatalogs: new PgServiceCatalogsRepository(tx),
					servicePrices: new PgServicePricesRepository(tx),
				}))
				const createCatalogService = new CreateServiceCatalogService(catalogUow)

				const [delCatalogRes, createCatalogRes] = await Promise.all([
					deleteService.execute(makeCtx(new AbortController().signal), { id: subForCatalogRace.id }),
					createCatalogService.execute(makeCtx(new AbortController().signal), {
						serviceName: "Race Service",
						serviceCategoryId: subForCatalogRace.id,
						serviceDurationMinutes: 30,
						initialPrice: { unitPrice: 100, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, status: "ACTIVE" },
					}),
				])

				if (delCatalogRes.isOk()) {
					expect(createCatalogRes._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)
				} else {
					expect(delCatalogRes.error).toBeInstanceOf(ConflictError)
					expect(createCatalogRes.isOk()).toBe(true)
				}

				const subA = (await createService.execute(makeCtx(new AbortController().signal), { name: "Race Reorder A", parentCategoryId: root.id }))._unsafeUnwrap()
				const subB = (await createService.execute(makeCtx(new AbortController().signal), { name: "Race Reorder B", parentCategoryId: root.id }))._unsafeUnwrap()
				const [delReorderRes, reorderRes] = await Promise.all([
					deleteService.execute(makeCtx(new AbortController().signal), { id: subA.id }),
					reorderService.execute(makeCtx(new AbortController().signal), { parentCategoryId: root.id, sortedIds: [subB.id, subA.id] }),
				])

				expect(delReorderRes.isOk()).toBe(true)
				if (reorderRes.isErr()) {
					expect(reorderRes.error).toBeInstanceOf(NotFoundError)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("delete rejects standard root (422), missing id (404), linked catalog of any status (409), and maps direct PG FK violation (23001/23503) to 409", async () => {
				const seeded = (await listService.execute(makeCtx(new AbortController().signal)))._unsafeUnwrap()
				const root = seeded[0]
				if (root === undefined) {
					throw new Error("Expected seeded root")
				}

				expect((await deleteService.execute(makeCtx(new AbortController().signal), { id: root.id }))._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect((await deleteService.execute(makeCtx(new AbortController().signal), { id: 999999 }))._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError)

				let lastLinkedSubId = 0
				for (const status of ["DRAFT", "ACTIVE", "SUSPENDED", "DISCONTINUED"] as const) {
					const sub = (
						await createService.execute(makeCtx(new AbortController().signal), {
							name: `Sub-${status}`,
							parentCategoryId: root.id,
						})
					)._unsafeUnwrap()
					lastLinkedSubId = sub.id

					await pg.db
						.insertInto("service_catalogs")
						.values({
							service_name: `Svc-${status}`,
							service_category_id: String(sub.id),
							description: null,
							service_duration_minutes: 30,
							pre_buffer_minutes: 0,
							post_buffer_minutes: 0,
							requires_appointment: false,
							requires_veterinarian: false,
							is_taxable: false,
							status: status,
						})
						.execute()

					const delErr = (await deleteService.execute(makeCtx(new AbortController().signal), { id: sub.id }))._unsafeUnwrapErr()
					expect(delErr).toBeInstanceOf(ConflictError)
					expect(delErr.message).toBe("Service category cannot be deleted because it is used by one or more service catalogs.")
				}

				// Exercise direct deleteById against real PG ON DELETE RESTRICT error (23001) on both FKs
				const uow = new KyselyUnitOfWork<ServiceCategoryUnitOfWorkRepos>(pg.db, (tx) => ({
					serviceCategories: new PgServiceCategoriesRepository(tx),
				}))
				const parentFkErr = (await uow.run((repos) => repos.serviceCategories.deleteById(makeCtx(new AbortController().signal), root.id)))._unsafeUnwrapErr()
				expect(parentFkErr).toBeInstanceOf(ConflictError)
				expect((parentFkErr as ConflictError).constraint).toBe("service_categories_parent_category_id_fkey")
				expect(parentFkErr.message).toBe("Service category cannot be deleted because it has child subcategories.")

				const catalogFkErr = (await uow.run((repos) => repos.serviceCategories.deleteById(makeCtx(new AbortController().signal), lastLinkedSubId)))._unsafeUnwrapErr()
				expect(catalogFkErr).toBeInstanceOf(ConflictError)
				expect((catalogFkErr as ConflictError).constraint).toBe("service_catalogs_service_category_id_fkey")
				expect(catalogFkErr.message).toBe("Service category cannot be deleted because it is used by one or more service catalogs.")

				// Verify simulated 23503 on allowlisted constraint maps to ConflictError and unknown constraint maps to UnexpectedError
				const allowlisted23503 = await new PgServiceCategoriesRepository({
					deleteFrom() {
						return {
							where() {
								return {
									execute() {
										return Promise.reject({ code: "23503", constraint_name: "service_catalogs_service_category_id_fkey" })
									},
								}
							},
						}
					},
				} as unknown as Transaction<DB>).deleteById(makeCtx(new AbortController().signal), 1)
				const allowlistedErr = allowlisted23503._unsafeUnwrapErr()
				expect(allowlistedErr).toBeInstanceOf(ConflictError)
				expect((allowlistedErr as ConflictError).constraint).toBe("service_catalogs_service_category_id_fkey")

				const unknown23503 = await new PgServiceCategoriesRepository({
					deleteFrom() {
						return {
							where() {
								return {
									execute() {
										return Promise.reject({ code: "23503", constraint_name: "some_other_fkey" })
									},
								}
							},
						}
					},
				} as unknown as Transaction<DB>).deleteById(makeCtx(new AbortController().signal), 1)
				expect(unknown23503._unsafeUnwrapErr()).toBeInstanceOf(UnexpectedError)
			})

			test("rejects reorder missing parent (404), custom parent (422), missing id (404), wrong-parent id (422), and incomplete set (422)", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined || seeded.value[1] === undefined) {
					throw new Error("Expected seeded rows")
				}
				const root1 = seeded.value[0]
				const root2 = seeded.value[1]
				const childA = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Child A",
					parentCategoryId: root2.id,
				})
				const childB = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Child B",
					parentCategoryId: root1.id,
				})
				if (childA.isErr() || childB.isErr()) {
					throw new Error("Expected created children")
				}

				expect(
					(await reorderService.execute(makeCtx(new AbortController().signal), { parentCategoryId: 999999, sortedIds: [childA.value.id] }))._unsafeUnwrapErr()
				).toBeInstanceOf(NotFoundError)
				expect(
					(await reorderService.execute(makeCtx(new AbortController().signal), { parentCategoryId: childA.value.id, sortedIds: [childB.value.id] }))._unsafeUnwrapErr()
				).toBeInstanceOf(DomainValidationError)
				expect(
					(await reorderService.execute(makeCtx(new AbortController().signal), { parentCategoryId: root1.id, sortedIds: [childB.value.id, 999999] }))._unsafeUnwrapErr()
				).toBeInstanceOf(NotFoundError)
				expect(
					(
						await reorderService.execute(makeCtx(new AbortController().signal), {
							parentCategoryId: root1.id,
							sortedIds: [childB.value.id, childA.value.id],
						})
					)._unsafeUnwrapErr()
				).toBeInstanceOf(DomainValidationError)
				expect((await reorderService.execute(makeCtx(new AbortController().signal), { parentCategoryId: null, sortedIds: [root1.id] }))._unsafeUnwrapErr()).toBeInstanceOf(
					DomainValidationError
				)
			})

			test("enforces missing parent (404) and custom parent (422)", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal))
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded row")
				}
				const root = seeded.value[0]

				const missingParent = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Orphan",
					parentCategoryId: 999999,
				})
				expect(missingParent.isErr() && missingParent.error).toBeInstanceOf(NotFoundError)

				const child = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Valid Child",
					parentCategoryId: root.id,
				})
				if (child.isErr()) {
					throw child.error
				}

				const grandChild = await createService.execute(makeCtx(new AbortController().signal), {
					name: "Grandchild",
					parentCategoryId: child.value.id,
				})
				expect(grandChild.isErr() && grandChild.error).toBeInstanceOf(DomainValidationError)
			})
		})

		describe("Exception cases", () => {
			test("repo methods return RequestAbortedError immediately without touching DB when already aborted", async () => {
				let dbTouches = 0
				const neverUsedTx = {
					selectFrom() {
						dbTouches++
						throw new Error("must not touch DB")
					},
					insertInto() {
						dbTouches++
						throw new Error("must not touch DB")
					},
					updateTable() {
						dbTouches++
						throw new Error("must not touch DB")
					},
					deleteFrom() {
						dbTouches++
						throw new Error("must not touch DB")
					},
				} as unknown as Transaction<DB>

				const repo = new PgServiceCategoriesRepository(neverUsedTx)
				const controller = new AbortController()
				controller.abort("disconnected")
				const ctx = makeCtx(controller.signal)

				const findRes = await repo.findById(ctx, 1)
				expect(findRes.isErr() && findRes.error).toBeInstanceOf(RequestAbortedError)

				const findIdsRes = await repo.findByIds(ctx, [1, 2])
				expect(findIdsRes.isErr() && findIdsRes.error).toBeInstanceOf(RequestAbortedError)

				const findLockRes = await repo.findByIdForUpdate(ctx, 1)
				expect(findLockRes.isErr() && findLockRes.error).toBeInstanceOf(RequestAbortedError)

				const findIdsLockRes = await repo.findByIdsForUpdate(ctx, [1, 2])
				expect(findIdsLockRes.isErr() && findIdsLockRes.error).toBeInstanceOf(RequestAbortedError)

				const scopeRes = await repo.findScopeForReorderForUpdate(ctx, null)
				expect(scopeRes.isErr() && scopeRes.error).toBeInstanceOf(RequestAbortedError)

				const maxRes = await repo.findMaxDisplayOrderByParent(ctx, 1)
				expect(maxRes.isErr() && maxRes.error).toBeInstanceOf(RequestAbortedError)

				const linkedRes = await repo.hasLinkedServiceCatalogs(ctx, 1)
				expect(linkedRes.isErr() && linkedRes.error).toBeInstanceOf(RequestAbortedError)

				const createRes = await repo.create(ctx, {
					name: "X",
					description: null,
					parentCategoryId: 1,
					isCustom: true,
					displayOrder: 10,
				})
				expect(createRes.isErr() && createRes.error).toBeInstanceOf(RequestAbortedError)

				const updateRes = await repo.applyUpdate(ctx, 1, { name: "Y" })
				expect(updateRes.isErr() && updateRes.error).toBeInstanceOf(RequestAbortedError)

				const reorderRes = await repo.applyDisplayOrders(ctx, [{ id: 1, displayOrder: 10 }])
				expect(reorderRes.isErr() && reorderRes.error).toBeInstanceOf(RequestAbortedError)

				const deleteRes = await repo.deleteById(ctx, 1)
				expect(deleteRes.isErr() && deleteRes.error).toBeInstanceOf(RequestAbortedError)

				expect(dbTouches).toBe(0)
			})
		})
	})
})
