import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"
import { type Transaction, sql } from "kysely"
import postgres from "postgres"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"
import { PgServiceCategoriesReadRepository } from "src/module/clinic-settings/repository/pg-service-categories-read.repo"
import { PgServiceCategoriesRepository } from "src/module/clinic-settings/repository/pg-service-categories.repo"
import { CreateServiceCategoryService } from "src/module/clinic-settings/use-case/command/create-service-category/create-service-category.service"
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

	beforeAll(async () => {
		pg = await startTestPostgres()
		const uow = new KyselyUnitOfWork<ServiceCategoryUnitOfWorkRepos>(pg.db, (tx) => ({
			serviceCategories: new PgServiceCategoriesRepository(tx),
		}))
		listService = new ListServiceCategoriesService(new PgServiceCategoriesReadRepository(pg.db))
		createService = new CreateServiceCategoryService(uow)
		updateService = new UpdateServiceCategoryService(uow)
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
				const first = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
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
					expect(row.isActive).toBe(true)
					expect(row.parentCategoryId).toBeNull()
				}

				const consultation = first.value[0]
				if (consultation === undefined) {
					throw new Error("Expected seeded CONSULTATION row")
				}

				await sql`UPDATE service_categories SET name = 'ชื่อคลินิกกำหนดเอง', display_order = 15 WHERE id = ${String(consultation.id)}`.execute(pg.db)
				await runSeedFile(pg.connectionUri)

				const after = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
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
							is_active: true,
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
						isActive: true,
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
				const seeded = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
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
				const seeded = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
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
				const seeded = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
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
							is_active: true,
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
				const seeded = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
				if (seeded.isErr() || seeded.value[0] === undefined) {
					throw new Error("Expected seeded row")
				}
				const rootId = String(seeded.value[0].id)

				const invalidRows = [
					// custom missing parent
					{ code: null, name: "Bad1", description: null, parent_category_id: null, is_custom: true, is_active: true, display_order: 0 },
					// custom with code
					{ code: "CUSTOM_CODE", name: "Bad2", description: null, parent_category_id: rootId, is_custom: true, is_active: true, display_order: 0 },
					// standard inactive
					{ code: "BAD_CODE", name: "Bad3", description: null, parent_category_id: null, is_custom: false, is_active: false, display_order: 0 },
					// standard with parent
					{ code: "CONSULTATION", name: "Bad4", description: null, parent_category_id: rootId, is_custom: false, is_active: true, display_order: 0 },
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
				const seeded = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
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
						display_order: 0,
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
			test("creates custom subcategories, filters by is_active, sorts display_order ASC then id ASC, and preserves updated_at on no-op", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
				if (seeded.isErr() || seeded.value[0] === undefined || seeded.value[1] === undefined) {
					throw new Error("Expected seeded rows")
				}
				const root1 = seeded.value[0]
				const root2 = seeded.value[1]

				const activeChild = await createService.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกโรคผิวหนัง",
					description: "  ตรวจผิวหนัง  ",
					parentCategoryId: root1.id,
					displayOrder: 5,
					isActive: true,
				})
				expect(activeChild.isOk()).toBe(true)
				if (activeChild.isErr()) {
					return
				}
				expect(activeChild.value.code).toBeNull()
				expect(activeChild.value.isCustom).toBe(true)
				expect(activeChild.value.description).toBe("ตรวจผิวหนัง")

				const inactiveChild = await createService.execute(makeCtx(new AbortController().signal), {
					name: "คลินิกยกเลิก",
					description: "   ",
					parentCategoryId: root2.id,
					displayOrder: 5,
					isActive: false,
				})
				expect(inactiveChild.isOk()).toBe(true)
				if (inactiveChild.isErr()) {
					return
				}
				expect(inactiveChild.value.description).toBeNull()

				const onlyInactive = await listService.execute(makeCtx(new AbortController().signal), { isActive: false })
				expect(onlyInactive.isOk()).toBe(true)
				if (onlyInactive.isOk()) {
					expect(onlyInactive.value.map((r) => r.id)).toEqual([inactiveChild.value.id])
				}

				const onlyActive = await listService.execute(makeCtx(new AbortController().signal), { isActive: true })
				expect(onlyActive.isOk()).toBe(true)
				if (onlyActive.isOk()) {
					expect(onlyActive.value).toHaveLength(12)
					expect(onlyActive.value[0]?.id).toBe(activeChild.value.id)
				}

				// Check updated_at preservation on no-op vs real update
				await sql`UPDATE service_categories SET updated_at = '2025-01-01T00:00:00.000Z' WHERE id = ${String(activeChild.value.id)}`.execute(pg.db)
				const beforeNoop = await listService.execute(makeCtx(new AbortController().signal), { isActive: true })
				const noopUpdatedAtBefore = beforeNoop.isOk() ? beforeNoop.value.find((r) => r.id === activeChild.value.id)?.updatedAt : undefined

				const noopRes = await updateService.execute(makeCtx(new AbortController().signal), {
					id: activeChild.value.id,
					name: "  คลินิกโรคผิวหนัง  ",
					description: "ตรวจผิวหนัง",
					parentCategoryId: root1.id,
					displayOrder: 5,
					isActive: true,
				})
				expect(noopRes.isOk()).toBe(true)

				const afterNoop = await listService.execute(makeCtx(new AbortController().signal), { isActive: true })
				const noopUpdatedAtAfter = afterNoop.isOk() ? afterNoop.value.find((r) => r.id === activeChild.value.id)?.updatedAt : undefined
				expect(noopUpdatedAtAfter).toBe(noopUpdatedAtBefore)

				const realUpdate = await updateService.execute(makeCtx(new AbortController().signal), {
					id: activeChild.value.id,
					name: "คลินิกผิวหนังและขน",
					description: null,
					parentCategoryId: root2.id,
					displayOrder: 15,
					isActive: false,
				})
				expect(realUpdate.isOk()).toBe(true)

				const afterReal = await listService.execute(makeCtx(new AbortController().signal), { isActive: false })
				const updated = afterReal.isOk() ? afterReal.value.find((r) => r.id === activeChild.value.id) : undefined
				expect(updated?.name).toBe("คลินิกผิวหนังและขน")
				expect(updated?.description).toBeNull()
				expect(updated?.parentCategoryId).toBe(root2.id)
				expect(updated?.displayOrder).toBe(15)
				expect(updated?.isActive).toBe(false)
				expect(updated?.updatedAt).not.toBe(noopUpdatedAtBefore)
			})
		})

		describe("Unhappy cases", () => {
			test("enforces missing parent (404), custom parent (422), and root lock (422)", async () => {
				const seeded = await listService.execute(makeCtx(new AbortController().signal), { isActive: null })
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

				const deactivateRoot = await updateService.execute(makeCtx(new AbortController().signal), {
					id: root.id,
					name: root.name,
					description: root.description,
					parentCategoryId: null,
					displayOrder: root.displayOrder,
					isActive: false,
				})
				expect(deactivateRoot.isErr() && deactivateRoot.error).toBeInstanceOf(DomainValidationError)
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
				} as unknown as Transaction<DB>

				const repo = new PgServiceCategoriesRepository(neverUsedTx)
				const controller = new AbortController()
				controller.abort("disconnected")
				const ctx = makeCtx(controller.signal)

				const findRes = await repo.findById(ctx, 1)
				expect(findRes.isErr() && findRes.error).toBeInstanceOf(RequestAbortedError)

				const findLockRes = await repo.findByIdForUpdate(ctx, 1)
				expect(findLockRes.isErr() && findLockRes.error).toBeInstanceOf(RequestAbortedError)

				const createRes = await repo.create(ctx, {
					name: "X",
					description: null,
					parentCategoryId: 1,
					isCustom: true,
					isActive: true,
					displayOrder: 0,
				})
				expect(createRes.isErr() && createRes.error).toBeInstanceOf(RequestAbortedError)

				const updateRes = await repo.applyUpdate(ctx, 1, { name: "Y" })
				expect(updateRes.isErr() && updateRes.error).toBeInstanceOf(RequestAbortedError)

				expect(dbTouches).toBe(0)
			})
		})
	})
})
