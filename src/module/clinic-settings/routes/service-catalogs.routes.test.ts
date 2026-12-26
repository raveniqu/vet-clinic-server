import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { createApp } from "src/app"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import type { ServiceCatalogRecord, ServiceCatalogWithInitialPriceRecord } from "src/module/clinic-settings/domain/service-catalog.domain"
import { createClinicSettingsRoutes } from "src/module/clinic-settings/routes"
import { createClinicBusinessHoursRoutes } from "src/module/clinic-settings/routes/clinic-business-hours.routes"
import { createClinicProfileRoutes } from "src/module/clinic-settings/routes/clinic-profile.routes"
import { createServiceCatalogsRoutes } from "src/module/clinic-settings/routes/service-catalogs.routes"
import type { CreateServiceCatalogRequest, CreateServiceCatalogUseCase } from "src/module/clinic-settings/use-case/command/create-service-catalog/create-service-catalog.service"
import type { UpdateClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import type { UpdateClinicProfileUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-profile/update-clinic-profile.service"
import type { UpdateServiceCatalogRequest, UpdateServiceCatalogUseCase } from "src/module/clinic-settings/use-case/command/update-service-catalog/update-service-catalog.service"
import type { GetClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import type { GetClinicProfileUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-profile/get-clinic-profile.service"
import type { GetServiceCatalogUseCase } from "src/module/clinic-settings/use-case/query/get-service-catalog/get-service-catalog.service"
import type { ListServiceCatalogsRequest, ListServiceCatalogsUseCase } from "src/module/clinic-settings/use-case/query/list-service-catalogs/list-service-catalogs.service"
import type { AuthGuardDeps } from "src/shared/http/auth-plugin"
import { unusedServiceCategoriesRoutes, unusedServicePricesRoutes } from "./clinic-settings-routes.test-helper"

const sampleCatalog: ServiceCatalogRecord = {
	id: 1,
	serviceName: "General Checkup",
	serviceCategoryId: 1,
	categoryCode: "CONSULTATION",
	description: "Routine exam",
	serviceDurationMinutes: 30,
	preBufferMinutes: 5,
	postBufferMinutes: 10,
	requiresAppointment: true,
	requiresVeterinarian: true,
	isTaxable: true,
	status: "ACTIVE",
	displayOrder: 10,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
}

const sampleCustomCatalog: ServiceCatalogRecord = {
	...sampleCatalog,
	id: 2,
	serviceCategoryId: 12,
	categoryCode: null,
	serviceName: "Derm Check",
}

const sampleCreated: ServiceCatalogWithInitialPriceRecord = {
	...sampleCatalog,
	initialPrice: {
		id: 101,
		serviceCatalogId: 1,
		unitPrice: 450.5,
		priceReason: "Opening price",
		effectiveFrom: "2026-01-01T00:00:00.000Z",
		effectiveTo: null,
		status: "ACTIVE",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	},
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

const defaultListService: ListServiceCatalogsUseCase = {
	async execute() {
		return ok([sampleCatalog, sampleCustomCatalog])
	},
}
const defaultGetService: GetServiceCatalogUseCase = {
	async execute() {
		return ok(sampleCatalog)
	},
}
const defaultCreateService: CreateServiceCatalogUseCase = {
	async execute() {
		return ok(sampleCreated)
	},
}
const defaultUpdateService: UpdateServiceCatalogUseCase = {
	async execute() {
		return ok(undefined)
	},
}

function makeTestApp(options: {
	readonly listService?: ListServiceCatalogsUseCase
	readonly getService?: GetServiceCatalogUseCase
	readonly createService?: CreateServiceCatalogUseCase
	readonly updateService?: UpdateServiceCatalogUseCase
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
			serviceCategoriesRoutes: unusedServiceCategoriesRoutes,
			serviceCatalogsRoutes: createServiceCatalogsRoutes({
				listServiceCatalogsService: options.listService ?? defaultListService,
				getServiceCatalogService: options.getService ?? defaultGetService,
				createServiceCatalogService: options.createService ?? defaultCreateService,
				updateServiceCatalogService: options.updateService ?? defaultUpdateService,
			}),
			servicePricesRoutes: unusedServicePricesRoutes,
		}),
	})
}

const validCreateBody = {
	service_name: "General Checkup",
	service_category_id: 1,
	description: "Routine exam",
	service_duration_minutes: 30,
	pre_buffer_minutes: 5,
	post_buffer_minutes: 10,
	requires_appointment: true,
	requires_veterinarian: true,
	is_taxable: true,
	status: "ACTIVE",
	display_order: 10,
	initial_price: {
		unit_price: 450.5,
		effective_from: "2026-01-01T00:00:00Z",
		effective_to: null,
		status: "ACTIVE",
		price_reason: "Opening price",
	},
}

const validUpdateBody = {
	service_name: "General Checkup",
	service_category_id: 1,
	description: null,
	service_duration_minutes: 30,
	pre_buffer_minutes: 5,
	post_buffer_minutes: 10,
	requires_appointment: true,
	requires_veterinarian: true,
	is_taxable: true,
	status: "ACTIVE",
	display_order: 10,
}

function makePostRequest(body: unknown): Request {
	return new Request("http://localhost/api/v1/clinic-settings/service-catalogs", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	})
}

function makePutRequest(id: string, body: unknown): Request {
	return new Request(`http://localhost/api/v1/clinic-settings/service-catalogs/${id}`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	})
}

describe("service-catalogs routes", () => {
	describe("GET /api/v1/clinic-settings/service-catalogs", () => {
		describe("Happy cases", () => {
			test("returns 200 with service_catalogs array and category_code mapped cleanly", async () => {
				const app = makeTestApp({})
				const res = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs"))
				expect(res.status).toBe(200)
				const body = await res.json()
				expect(body).toEqual({
					service_catalogs: [
						{
							id: 1,
							service_name: "General Checkup",
							service_category_id: 1,
							category_code: "CONSULTATION",
							description: "Routine exam",
							service_duration_minutes: 30,
							pre_buffer_minutes: 5,
							post_buffer_minutes: 10,
							requires_appointment: true,
							requires_veterinarian: true,
							is_taxable: true,
							status: "ACTIVE",
							display_order: 10,
							created_at: "2026-01-01T00:00:00.000Z",
							updated_at: "2026-01-01T00:00:00.000Z",
						},
						{
							id: 2,
							service_name: "Derm Check",
							service_category_id: 12,
							category_code: null,
							description: "Routine exam",
							service_duration_minutes: 30,
							pre_buffer_minutes: 5,
							post_buffer_minutes: 10,
							requires_appointment: true,
							requires_veterinarian: true,
							is_taxable: true,
							status: "ACTIVE",
							display_order: 10,
							created_at: "2026-01-01T00:00:00.000Z",
							updated_at: "2026-01-01T00:00:00.000Z",
						},
					],
				})
			})

			test("forwards optional category_id and status query filters", async () => {
				const state: { captured: ListServiceCatalogsRequest | null } = { captured: null }
				const app = makeTestApp({
					listService: {
						async execute(_ctx, req) {
							state.captured = req
							return ok([])
						},
					},
				})

				const res = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs?category_id=12&status=DISCONTINUED"))
				expect(res.status).toBe(200)
				expect(state.captured).toEqual({ categoryId: 12, status: "DISCONTINUED" })
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid category_id, invalid status, or extra query param", async () => {
				const app = makeTestApp({})
				for (const badQuery of ["category_id=0", "category_id=-1", "category_id=abc", "category_id=01", "category_id=1.5", "status=INVALID", "unknown=1"]) {
					const res = await app.handle(new Request(`http://localhost/api/v1/clinic-settings/service-catalogs?${badQuery}`))
					expect(res.status).toBe(400)
				}
			})

			test("returns 401 when auth guard is enforced and session is missing", async () => {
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
				const res = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs"))
				expect(res.status).toBe(401)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError and 500 without leaking reason on UnexpectedError", async () => {
				const abortApp = makeTestApp({
					listService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const abortRes = await abortApp.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs"))
				expect(abortRes.status).toBe(499)
				expect(await abortRes.json()).toEqual({ error_message: "Client disconnected" })

				const failApp = makeTestApp({
					listService: {
						async execute() {
							return err(new UnexpectedError("pg secret leak", null))
						},
					},
				})
				const failRes = await failApp.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs"))
				expect(failRes.status).toBe(500)
				expect(await failRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("GET /api/v1/clinic-settings/service-catalogs/:id", () => {
		describe("Happy cases", () => {
			test("returns 200 flat single-resource object", async () => {
				const app = makeTestApp({})
				const res = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs/1"))
				expect(res.status).toBe(200)
				const body = (await res.json()) as { id: number; category_code: string | null; service_catalog?: unknown }
				expect(body.id).toBe(1)
				expect(body.category_code).toBe("CONSULTATION")
				expect("service_catalog" in body).toBe(false)
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 for invalid path id and 404 when missing", async () => {
				const app = makeTestApp({
					getService: {
						async execute() {
							return err(new NotFoundError("Service catalog not found."))
						},
					},
				})
				for (const badId of ["0", "-1", "abc", "01"]) {
					const badRes = await app.handle(new Request(`http://localhost/api/v1/clinic-settings/service-catalogs/${badId}`))
					expect(badRes.status).toBe(400)
					expect(await badRes.json()).toEqual({ error_message: "Invalid path parameter: 'id' must be a positive integer." })
				}
				const notFoundRes = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs/999"))
				expect(notFoundRes.status).toBe(404)
				expect(await notFoundRes.json()).toEqual({ error_message: "Service catalog not found." })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on abort and 500 on unexpected failure", async () => {
				const abortApp = makeTestApp({
					getService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				expect((await abortApp.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs/1"))).status).toBe(499)

				const failApp = makeTestApp({
					getService: {
						async execute() {
							return err(new UnexpectedError("secret", null))
						},
					},
				})
				const failRes = await failApp.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs/1"))
				expect(failRes.status).toBe(500)
				expect(await failRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("POST /api/v1/clinic-settings/service-catalogs", () => {
		describe("Happy cases", () => {
			test("returns 201 with Location header and flat catalog plus initial_price object", async () => {
				let captured: CreateServiceCatalogRequest | null = null
				const app = makeTestApp({
					createService: {
						async execute(_ctx, req) {
							captured = req
							return ok(sampleCreated)
						},
					},
				})

				const res = await app.handle(makePostRequest(validCreateBody))
				expect(res.status).toBe(201)
				expect(res.headers.get("location")).toBe("/api/v1/clinic-settings/service-catalogs/1")
				const body = (await res.json()) as { id: number; category_code: string | null; initial_price: { unit_price: number; status: string } }
				expect(body.id).toBe(1)
				expect(body.category_code).toBe("CONSULTATION")
				expect(typeof body.initial_price.unit_price).toBe("number")
				expect(body.initial_price.unit_price).toBe(450.5)
				expect(body.initial_price.status).toBe("ACTIVE")
				expect(captured).not.toBeNull()
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 when initial_price is missing, null, has extra keys, or wire types are invalid", async () => {
				const app = makeTestApp({})
				const { initial_price: _omitted, ...withoutPrice } = validCreateBody
				const { effective_to: _omittedTo, ...priceWithoutEffectiveTo } = validCreateBody.initial_price

				const badBodies: unknown[] = [
					withoutPrice,
					{ ...validCreateBody, initial_price: null },
					{ ...validCreateBody, extra_field: true },
					{ ...validCreateBody, initial_price: { ...validCreateBody.initial_price, extra_nested: true } },
					{ ...validCreateBody, initial_price: priceWithoutEffectiveTo },
					{ ...validCreateBody, service_category_id: "1" },
					{ ...validCreateBody, service_duration_minutes: "30" },
					{ ...validCreateBody, service_duration_minutes: 0 },
					{ ...validCreateBody, service_duration_minutes: 481 },
					{ ...validCreateBody, pre_buffer_minutes: "5" },
					{ ...validCreateBody, post_buffer_minutes: 121 },
					{ ...validCreateBody, display_order: 32768 },
					{ ...validCreateBody, initial_price: { ...validCreateBody.initial_price, unit_price: "450.50" } },
					{ ...validCreateBody, initial_price: { ...validCreateBody.initial_price, effective_from: "not-a-date" } },
					{ ...validCreateBody, initial_price: { ...validCreateBody.initial_price, status: "ENDED" } },
				]

				for (const bad of badBodies) {
					const res = await app.handle(makePostRequest(bad))
					expect(res.status).toBe(400)
				}
			})

			test("maps 404, 409, and 422 errors verbatim", async () => {
				const notFoundApp = makeTestApp({
					createService: {
						async execute() {
							return err(new NotFoundError("Service category not found."))
						},
					},
				})
				const nfRes = await notFoundApp.handle(makePostRequest(validCreateBody))
				expect(nfRes.status).toBe(404)
				expect(await nfRes.json()).toEqual({ error_message: "Service category not found." })

				const conflictApp = makeTestApp({
					createService: {
						async execute() {
							return err(new ConflictError("A service catalog with this name already exists in this category.", "uq_service_catalogs_category_name_lower"))
						},
					},
				})
				const conflictRes = await conflictApp.handle(makePostRequest(validCreateBody))
				expect(conflictRes.status).toBe(409)
				expect(await conflictRes.json()).toEqual({ error_message: "A service catalog with this name already exists in this category." })

				const validationApp = makeTestApp({
					createService: {
						async execute() {
							return err(new DomainValidationError("Service category must be active."))
						},
					},
				})
				const valRes = await validationApp.handle(makePostRequest(validCreateBody))
				expect(valRes.status).toBe(422)
				expect(await valRes.json()).toEqual({ error_message: "Service category must be active." })
			})

			test("exposes no DELETE endpoint", async () => {
				const app = makeTestApp({})
				const res = await app.handle(new Request("http://localhost/api/v1/clinic-settings/service-catalogs/1", { method: "DELETE" }))
				expect(res.status).toBe(404)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on abort and 500 without leaking internal reason", async () => {
				const abortApp = makeTestApp({
					createService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				expect((await abortApp.handle(makePostRequest(validCreateBody))).status).toBe(499)

				const failApp = makeTestApp({
					createService: {
						async execute() {
							return err(new UnexpectedError("sensitive db detail", null))
						},
					},
				})
				const failRes = await failApp.handle(makePostRequest(validCreateBody))
				expect(failRes.status).toBe(500)
				expect(await failRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("PUT /api/v1/clinic-settings/service-catalogs/:id", () => {
		describe("Happy cases", () => {
			test("returns 204 with empty body on valid update", async () => {
				const state: { captured: UpdateServiceCatalogRequest | null } = { captured: null }
				const app = makeTestApp({
					updateService: {
						async execute(_ctx, req) {
							state.captured = req
							return ok(undefined)
						},
					},
				})

				const res = await app.handle(makePutRequest("1", validUpdateBody))
				expect(res.status).toBe(204)
				expect(await res.text()).toBe("")
				expect(state.captured).toEqual({
					id: 1,
					serviceName: "General Checkup",
					serviceCategoryId: 1,
					description: null,
					serviceDurationMinutes: 30,
					preBufferMinutes: 5,
					postBufferMinutes: 10,
					requiresAppointment: true,
					requiresVeterinarian: true,
					isTaxable: true,
					status: "ACTIVE",
					displayOrder: 10,
				})
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid path id, missing required key, extra key, or string-typed integer", async () => {
				const app = makeTestApp({})
				expect((await app.handle(makePutRequest("abc", validUpdateBody))).status).toBe(400)

				const { description: _omittedDesc, ...missingDesc } = validUpdateBody
				const { is_taxable: _omittedTax, ...missingTax } = validUpdateBody
				for (const bad of [missingDesc, missingTax, { ...validUpdateBody, initial_price: validCreateBody.initial_price }, { ...validUpdateBody, display_order: "10" }]) {
					expect((await app.handle(makePutRequest("1", bad))).status).toBe(400)
				}
			})

			test("maps 404, 409, and 422 errors verbatim", async () => {
				const notFoundApp = makeTestApp({
					updateService: {
						async execute() {
							return err(new NotFoundError("Service catalog not found."))
						},
					},
				})
				expect((await notFoundApp.handle(makePutRequest("999", validUpdateBody))).status).toBe(404)

				const conflictApp = makeTestApp({
					updateService: {
						async execute() {
							return err(new ConflictError("A service catalog with this name already exists in this category.", "uq_service_catalogs_category_name_lower"))
						},
					},
				})
				expect((await conflictApp.handle(makePutRequest("1", validUpdateBody))).status).toBe(409)

				const valApp = makeTestApp({
					updateService: {
						async execute() {
							return err(new DomainValidationError("Service category must be active."))
						},
					},
				})
				expect((await valApp.handle(makePutRequest("1", validUpdateBody))).status).toBe(422)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on abort and 500 without leaking internal reason", async () => {
				const abortApp = makeTestApp({
					updateService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				expect((await abortApp.handle(makePutRequest("1", validUpdateBody))).status).toBe(499)

				const failApp = makeTestApp({
					updateService: {
						async execute() {
							return err(new UnexpectedError("raw pg error", null))
						},
					},
				})
				const failRes = await failApp.handle(makePutRequest("1", validUpdateBody))
				expect(failRes.status).toBe(500)
				expect(await failRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})
})
