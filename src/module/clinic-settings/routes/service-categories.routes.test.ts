import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { createApp } from "src/app"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import type { ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"
import { createClinicSettingsRoutes } from "src/module/clinic-settings/routes"
import { createClinicBusinessHoursRoutes } from "src/module/clinic-settings/routes/clinic-business-hours.routes"
import { createClinicProfileRoutes } from "src/module/clinic-settings/routes/clinic-profile.routes"
import { createServiceCategoriesRoutes } from "src/module/clinic-settings/routes/service-categories.routes"
import type {
	CreateServiceCategoryRequest,
	CreateServiceCategoryUseCase,
} from "src/module/clinic-settings/use-case/command/create-service-category/create-service-category.service"
import type {
	ReorderServiceCategoriesRequest,
	ReorderServiceCategoriesUseCase,
} from "src/module/clinic-settings/use-case/command/reorder-service-categories/reorder-service-categories.service"
import type { UpdateClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import type { UpdateClinicProfileUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-profile/update-clinic-profile.service"
import type {
	UpdateServiceCategoryRequest,
	UpdateServiceCategoryUseCase,
} from "src/module/clinic-settings/use-case/command/update-service-category/update-service-category.service"
import type { GetClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import type { GetClinicProfileUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-profile/get-clinic-profile.service"
import type { ListServiceCategoriesRequest, ListServiceCategoriesUseCase } from "src/module/clinic-settings/use-case/query/list-service-categories/list-service-categories.service"
import type { AuthGuardDeps } from "src/shared/http/auth-plugin"
import { unusedServiceCatalogsRoutes, unusedServicePricesRoutes } from "./clinic-settings-routes.test-helper"

const sampleCategory: ServiceCategoryRecord = {
	id: 1,
	code: "CONSULTATION",
	name: "บริการตรวจและให้คำปรึกษา",
	description: "ตรวจอาการเจ็บป่วยทั่วไป",
	parentCategoryId: null,
	isCustom: false,
	isActive: true,
	displayOrder: 10,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
}

const sampleCustomCategory: ServiceCategoryRecord = {
	id: 12,
	code: null,
	name: "คลินิกโรคผิวหนัง",
	description: "ตรวจผิวหนังและภูมิแพ้",
	parentCategoryId: 1,
	isCustom: true,
	isActive: true,
	displayOrder: 15,
	createdAt: "2026-01-02T00:00:00.000Z",
	updatedAt: "2026-01-02T00:00:00.000Z",
}

const unusedProfileGetService: GetClinicProfileUseCase = {
	async execute() {
		throw new Error("unused")
	},
}
const unusedProfileUpdateService: UpdateClinicProfileUseCase = {
	async execute() {
		throw new Error("unused")
	},
}
const unusedBusinessHoursGetService: GetClinicBusinessHoursUseCase = {
	async execute() {
		throw new Error("unused")
	},
}
const unusedBusinessHoursUpdateService: UpdateClinicBusinessHoursUseCase = {
	async execute() {
		throw new Error("unused")
	},
}

const defaultListService: ListServiceCategoriesUseCase = {
	async execute() {
		return ok([sampleCategory])
	},
}
const defaultCreateService: CreateServiceCategoryUseCase = {
	async execute() {
		return ok(sampleCustomCategory)
	},
}
const defaultUpdateService: UpdateServiceCategoryUseCase = {
	async execute() {
		return ok(undefined)
	},
}
const defaultReorderService: ReorderServiceCategoriesUseCase = {
	async execute() {
		return ok(undefined)
	},
}

function makeTestApp(options: {
	readonly listService?: ListServiceCategoriesUseCase
	readonly createService?: CreateServiceCategoryUseCase
	readonly updateService?: UpdateServiceCategoryUseCase
	readonly reorderService?: ReorderServiceCategoriesUseCase
	readonly authGuard?: AuthGuardDeps
}) {
	return createApp({
		nodeEnv: options.authGuard?.nodeEnv ?? "test",
		corsOrigins: ["http://localhost:3000"],
		authGuard: options.authGuard,
		clinicSettingsRoutes: createClinicSettingsRoutes({
			profileRoutes: createClinicProfileRoutes({
				getClinicProfileService: unusedProfileGetService,
				updateClinicProfileService: unusedProfileUpdateService,
			}),
			businessHoursRoutes: createClinicBusinessHoursRoutes({
				getClinicBusinessHoursService: unusedBusinessHoursGetService,
				updateClinicBusinessHoursService: unusedBusinessHoursUpdateService,
			}),
			serviceCategoriesRoutes: createServiceCategoriesRoutes({
				listServiceCategoriesService: options.listService ?? defaultListService,
				createServiceCategoryService: options.createService ?? defaultCreateService,
				updateServiceCategoryService: options.updateService ?? defaultUpdateService,
				reorderServiceCategoriesService: options.reorderService ?? defaultReorderService,
			}),
			serviceCatalogsRoutes: unusedServiceCatalogsRoutes,
			servicePricesRoutes: unusedServicePricesRoutes,
		}),
	})
}

function makePostRequest(body: unknown, headers: Record<string, string> = {}): Request {
	return new Request("http://localhost/api/v1/clinic-settings/service-categories", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...headers,
		},
		body: JSON.stringify(body),
	})
}

function makePutRequest(id: string, body: unknown, headers: Record<string, string> = {}): Request {
	return new Request(`http://localhost/api/v1/clinic-settings/service-categories/${id}`, {
		method: "PUT",
		headers: {
			"content-type": "application/json",
			...headers,
		},
		body: JSON.stringify(body),
	})
}

function makePatchReorderRequest(body: unknown, headers: Record<string, string> = {}): Request {
	return new Request("http://localhost/api/v1/clinic-settings/service-categories/reorder", {
		method: "PATCH",
		headers: {
			"content-type": "application/json",
			...headers,
		},
		body: JSON.stringify(body),
	})
}

const validUpdateBody = {
	name: "คลินิกโรคผิวหนัง",
	description: "ตรวจผิวหนังและภูมิแพ้",
	parent_category_id: 1,
	is_active: true,
}

describe("service-categories routes", () => {
	describe("GET /api/v1/clinic-settings/service-categories", () => {
		describe("Happy cases", () => {
			test("returns 200 wrapped list and forwards is_active=null when omitted", async () => {
				const received: ListServiceCategoriesRequest[] = []
				const app = makeTestApp({
					listService: {
						async execute(_ctx, req) {
							received.push(req)
							return ok([sampleCategory, sampleCustomCategory])
						},
					},
				})

				const res = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-categories"))
				expect(res.status).toBe(200)
				expect(received).toEqual([{ isActive: null }])
				expect(await res.json()).toEqual({
					service_categories: [
						{
							id: 1,
							code: "CONSULTATION",
							name: "บริการตรวจและให้คำปรึกษา",
							description: "ตรวจอาการเจ็บป่วยทั่วไป",
							parent_category_id: null,
							is_custom: false,
							is_active: true,
							display_order: 10,
							created_at: "2026-01-01T00:00:00.000Z",
							updated_at: "2026-01-01T00:00:00.000Z",
						},
						{
							id: 12,
							code: null,
							name: "คลินิกโรคผิวหนัง",
							description: "ตรวจผิวหนังและภูมิแพ้",
							parent_category_id: 1,
							is_custom: true,
							is_active: true,
							display_order: 15,
							created_at: "2026-01-02T00:00:00.000Z",
							updated_at: "2026-01-02T00:00:00.000Z",
						},
					],
				})
			})

			test("forwards is_active=true and is_active=false query filters", async () => {
				const received: ListServiceCategoriesRequest[] = []
				const app = makeTestApp({
					listService: {
						async execute(_ctx, req) {
							received.push(req)
							return ok([])
						},
					},
				})

				const resTrue = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-categories?is_active=true"))
				const resFalse = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-categories?is_active=false"))
				expect(resTrue.status).toBe(200)
				expect(resFalse.status).toBe(200)
				expect(received).toEqual([{ isActive: true }, { isActive: false }])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid is_active query value or unknown query key", async () => {
				const app = makeTestApp({})

				for (const qs of ["?is_active=1", "?is_active=yes", "?is_active=TRUE", "?is_active=", "?unknown=1"]) {
					const res = await app.handle(new Request(`http://localhost/api/v1/clinic-settings/service-categories${qs}`))
					expect(res.status).toBe(400)
				}
			})

			test("enforces auth guard when auth mode is enforced", async () => {
				const app = makeTestApp({
					authGuard: {
						nodeEnv: "production",
						authEnforce: true,
						allowedOrigins: ["http://localhost:3000"],
						cookieOptions: {
							secure: false,
							domain: null,
						},
						authenticateSession: {
							async execute() {
								return err(new UnauthorizedError("Authentication required"))
							},
						},
					},
				})

				const res = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-categories"))
				expect(res.status).toBe(401)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError and 500 without leaking reason on UnexpectedError", async () => {
				const appAbort = makeTestApp({
					listService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const res499 = await appAbort.handle(new Request("http://localhost/api/v1/clinic-settings/service-categories"))
				expect(res499.status).toBe(499)
				expect(await res499.json()).toEqual({ error_message: "Client disconnected" })

				const appFail = makeTestApp({
					listService: {
						async execute() {
							return err(new UnexpectedError("pg detail leak", null))
						},
					},
				})
				const res500 = await appFail.handle(new Request("http://localhost/api/v1/clinic-settings/service-categories"))
				expect(res500.status).toBe(500)
				expect(await res500.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("POST /api/v1/clinic-settings/service-categories", () => {
		describe("Happy cases", () => {
			test("returns 201 flat category object and Location header", async () => {
				const received: CreateServiceCategoryRequest[] = []
				const app = makeTestApp({
					createService: {
						async execute(_ctx, req) {
							received.push(req)
							return ok(sampleCustomCategory)
						},
					},
				})

				const res = await app.handle(
					makePostRequest({
						name: "คลินิกโรคผิวหนัง",
						description: "   ",
						parent_category_id: 1,
						is_active: true,
					})
				)
				expect(res.status).toBe(201)
				expect(res.headers.get("location")).toBe("/api/v1/clinic-settings/service-categories/12")
				expect(received).toEqual([
					{
						name: "คลินิกโรคผิวหนัง",
						description: "   ",
						parentCategoryId: 1,
						isActive: true,
					},
				])
				expect(await res.json()).toEqual({
					id: 12,
					code: null,
					name: "คลินิกโรคผิวหนัง",
					description: "ตรวจผิวหนังและภูมิแพ้",
					parent_category_id: 1,
					is_custom: true,
					is_active: true,
					display_order: 15,
					created_at: "2026-01-02T00:00:00.000Z",
					updated_at: "2026-01-02T00:00:00.000Z",
				})
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on extra unknown field, removed display_order, string-typed integers, or missing parent_category_id", async () => {
				const app = makeTestApp({})

				const badPayloads = [
					{ name: "X", parent_category_id: 1, extra: "nope" },
					{ name: "X", parent_category_id: "1" },
					{ name: "X", parent_category_id: 1, display_order: 5 },
					{ name: "X", parent_category_id: 1, display_order: "5" },
					{ name: "X" },
				]

				for (const payload of badPayloads) {
					const res = await app.handle(makePostRequest(payload))
					expect(res.status).toBe(400)
				}
			})

			test("maps DomainValidationError to 422, NotFoundError to 404, and ConflictError to 409", async () => {
				const app422 = makeTestApp({
					createService: {
						async execute() {
							return err(new DomainValidationError("Field 'name' cannot be blank."))
						},
					},
				})
				const res422 = await app422.handle(makePostRequest({ name: "   ", parent_category_id: 1 }))
				expect(res422.status).toBe(422)
				expect(await res422.json()).toEqual({ error_message: "Field 'name' cannot be blank." })

				const app404 = makeTestApp({
					createService: {
						async execute() {
							return err(new NotFoundError("Parent service category not found."))
						},
					},
				})
				const res404 = await app404.handle(makePostRequest({ name: "X", parent_category_id: 999 }))
				expect(res404.status).toBe(404)
				expect(await res404.json()).toEqual({ error_message: "Parent service category not found." })

				const app409 = makeTestApp({
					createService: {
						async execute() {
							return err(new ConflictError("A service category with this name already exists.", "uq_service_categories_name_lower"))
						},
					},
				})
				const res409 = await app409.handle(makePostRequest({ name: "Dup", parent_category_id: 1 }))
				expect(res409.status).toBe(409)
				expect(await res409.json()).toEqual({ error_message: "A service category with this name already exists." })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on abort and 500 on unexpected error", async () => {
				const appAbort = makeTestApp({
					createService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const res499 = await appAbort.handle(makePostRequest({ name: "X", parent_category_id: 1 }))
				expect(res499.status).toBe(499)
				expect(await res499.json()).toEqual({ error_message: "Client disconnected" })

				const appFail = makeTestApp({
					createService: {
						async execute() {
							return err(new UnexpectedError("boom", null))
						},
					},
				})
				const res500 = await appFail.handle(makePostRequest({ name: "X", parent_category_id: 1 }))
				expect(res500.status).toBe(500)
				expect(await res500.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("PUT /api/v1/clinic-settings/service-categories/:id", () => {
		describe("Happy cases", () => {
			test("returns 204 and forwards parsed id and full payload", async () => {
				const received: UpdateServiceCategoryRequest[] = []
				const app = makeTestApp({
					updateService: {
						async execute(_ctx, req) {
							received.push(req)
							return ok(undefined)
						},
					},
				})

				const res = await app.handle(makePutRequest("12", validUpdateBody))
				expect(res.status).toBe(204)
				expect(received).toEqual([
					{
						id: 12,
						name: "คลินิกโรคผิวหนัง",
						description: "ตรวจผิวหนังและภูมิแพ้",
						parentCategoryId: 1,
						isActive: true,
					},
				])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid path id, missing required key, removed display_order, string-typed int, or unknown extra field", async () => {
				const app = makeTestApp({})

				for (const badId of ["0", "-1", "01", "abc", "1.5"]) {
					const res = await app.handle(makePutRequest(badId, validUpdateBody))
					expect(res.status).toBe(400)
				}

				const { description: _omitDesc, ...missingDesc } = validUpdateBody
				const badBodies = [
					missingDesc,
					{ ...validUpdateBody, parent_category_id: "1" },
					{ ...validUpdateBody, display_order: 15 },
					{ ...validUpdateBody, display_order: "15" },
					{ ...validUpdateBody, extra: true },
				]

				for (const body of badBodies) {
					const res = await app.handle(makePutRequest("12", body))
					expect(res.status).toBe(400)
				}
			})

			test("maps 404, 409, and 422 cleanly", async () => {
				const app404 = makeTestApp({
					updateService: {
						async execute() {
							return err(new NotFoundError("Service category not found."))
						},
					},
				})
				const res404 = await app404.handle(makePutRequest("999", validUpdateBody))
				expect(res404.status).toBe(404)

				const app409 = makeTestApp({
					updateService: {
						async execute() {
							return err(new ConflictError("A service category with this name already exists.", "uq_service_categories_name_lower"))
						},
					},
				})
				const res409 = await app409.handle(makePutRequest("12", validUpdateBody))
				expect(res409.status).toBe(409)

				const app422 = makeTestApp({
					updateService: {
						async execute() {
							return err(new DomainValidationError("Standard root category cannot be deactivated."))
						},
					},
				})
				const res422 = await app422.handle(makePutRequest("1", { ...validUpdateBody, parent_category_id: null, is_active: false }))
				expect(res422.status).toBe(422)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on abort and 500 on unexpected error", async () => {
				const appAbort = makeTestApp({
					updateService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const res499 = await appAbort.handle(makePutRequest("12", validUpdateBody))
				expect(res499.status).toBe(499)

				const appFail = makeTestApp({
					updateService: {
						async execute() {
							return err(new UnexpectedError("boom", null))
						},
					},
				})
				const res500 = await appFail.handle(makePutRequest("12", validUpdateBody))
				expect(res500.status).toBe(500)
			})
		})
	})

	describe("PATCH /api/v1/clinic-settings/service-categories/reorder", () => {
		describe("Happy cases", () => {
			test("returns 204 and forwards root and subcategory reorder payloads", async () => {
				const received: ReorderServiceCategoriesRequest[] = []
				const app = makeTestApp({
					reorderService: {
						async execute(_ctx, req) {
							received.push(req)
							return ok(undefined)
						},
					},
				})

				const rootRes = await app.handle(makePatchReorderRequest({ parent_category_id: null, sorted_ids: [2, 1] }))
				expect(rootRes.status).toBe(204)
				expect(await rootRes.text()).toBe("")

				const subRes = await app.handle(makePatchReorderRequest({ parent_category_id: 1, sorted_ids: [21, 20] }))
				expect(subRes.status).toBe(204)

				expect(received).toEqual([
					{ parentCategoryId: null, sortedIds: [2, 1] },
					{ parentCategoryId: 1, sortedIds: [21, 20] },
				])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid body shapes, empty sorted_ids, string-typed integers, or extra fields", async () => {
				const app = makeTestApp({})
				const badPayloads = [
					{ sorted_ids: [1, 2] },
					{ parent_category_id: null, sorted_ids: [] },
					{ parent_category_id: "1", sorted_ids: [2] },
					{ parent_category_id: 1, sorted_ids: ["2"] },
					{ parent_category_id: 0, sorted_ids: [1] },
					{ parent_category_id: null, sorted_ids: [0] },
					{ parent_category_id: null, sorted_ids: [1.5] },
					{ parent_category_id: null, sorted_ids: Array.from({ length: 3277 }, (_, i) => i + 1) },
					{ parent_category_id: null, sorted_ids: [1], extra: true },
				]

				for (const payload of badPayloads) {
					const res = await app.handle(makePatchReorderRequest(payload))
					expect(res.status).toBe(400)
				}
			})

			test("maps 404 and 422 errors verbatim", async () => {
				const app404 = makeTestApp({
					reorderService: {
						async execute() {
							return err(new NotFoundError("Parent service category not found."))
						},
					},
				})
				const res404 = await app404.handle(makePatchReorderRequest({ parent_category_id: 999, sorted_ids: [1] }))
				expect(res404.status).toBe(404)
				expect(await res404.json()).toEqual({ error_message: "Parent service category not found." })

				const app422 = makeTestApp({
					reorderService: {
						async execute() {
							return err(new DomainValidationError("Field 'sorted_ids' must not contain duplicate IDs."))
						},
					},
				})
				const res422 = await app422.handle(makePatchReorderRequest({ parent_category_id: null, sorted_ids: [1, 1] }))
				expect(res422.status).toBe(422)
				expect(await res422.json()).toEqual({ error_message: "Field 'sorted_ids' must not contain duplicate IDs." })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on abort and 500 on unexpected error", async () => {
				const appAbort = makeTestApp({
					reorderService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				expect((await appAbort.handle(makePatchReorderRequest({ parent_category_id: null, sorted_ids: [1] }))).status).toBe(499)

				const appFail = makeTestApp({
					reorderService: {
						async execute() {
							return err(new UnexpectedError("boom", null))
						},
					},
				})
				const res500 = await appFail.handle(makePatchReorderRequest({ parent_category_id: null, sorted_ids: [1] }))
				expect(res500.status).toBe(500)
				expect(await res500.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})
})
