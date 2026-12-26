import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { createApp } from "src/app"
import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import type { ServicePriceRecord } from "src/module/clinic-settings/domain/service-price.domain"
import { createClinicSettingsRoutes } from "src/module/clinic-settings/routes"
import { createClinicBusinessHoursRoutes } from "src/module/clinic-settings/routes/clinic-business-hours.routes"
import { createClinicProfileRoutes } from "src/module/clinic-settings/routes/clinic-profile.routes"
import { createServicePricesRoutes } from "src/module/clinic-settings/routes/service-prices.routes"
import type { CreateServicePriceRequest, CreateServicePriceUseCase } from "src/module/clinic-settings/use-case/command/create-service-price/create-service-price.service"
import type {
	TransitionServicePriceStatusRequest,
	TransitionServicePriceStatusUseCase,
} from "src/module/clinic-settings/use-case/command/transition-service-price-status/transition-service-price-status.service"
import type { UpdateClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import type { UpdateClinicProfileUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-profile/update-clinic-profile.service"
import type { UpdateServicePriceRequest, UpdateServicePriceUseCase } from "src/module/clinic-settings/use-case/command/update-service-price/update-service-price.service"
import type { GetClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import type { GetClinicProfileUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-profile/get-clinic-profile.service"
import type { ListServicePricesRequest, ListServicePricesUseCase } from "src/module/clinic-settings/use-case/query/list-service-prices/list-service-prices.service"
import type { AuthGuardDeps } from "src/shared/http/auth-plugin"
import { unusedServiceCatalogsRoutes, unusedServiceCategoriesRoutes } from "./clinic-settings-routes.test-helper"

const samplePrice: ServicePriceRecord = {
	id: 101,
	serviceCatalogId: 10,
	unitPrice: 450.5,
	priceReason: "Standard tariff",
	effectiveFrom: "2026-06-01T00:00:00.000Z",
	effectiveTo: null,
	status: "ACTIVE",
	createdAt: "2026-06-01T00:00:00.000Z",
	updatedAt: "2026-06-01T00:00:00.000Z",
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

function makeTestApp(options: {
	readonly listService?: ListServicePricesUseCase
	readonly createService?: CreateServicePriceUseCase
	readonly updateService?: UpdateServicePriceUseCase
	readonly transitionService?: TransitionServicePriceStatusUseCase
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
			serviceCatalogsRoutes: unusedServiceCatalogsRoutes,
			servicePricesRoutes: createServicePricesRoutes({
				listServicePricesService: options.listService ?? {
					async execute() {
						return ok([samplePrice])
					},
				},
				createServicePriceService: options.createService ?? {
					async execute() {
						return ok(samplePrice)
					},
				},
				updateServicePriceService: options.updateService ?? {
					async execute() {
						return ok(undefined)
					},
				},
				transitionServicePriceStatusService: options.transitionService ?? {
					async execute() {
						return ok(undefined)
					},
				},
			}),
		}),
	})
}

function jsonRequest(method: string, path: string, body?: unknown): Request {
	return new Request(`http://localhost${path}`, {
		method: method,
		headers: body === undefined ? undefined : { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
}

const validCreateBody = {
	service_catalog_id: 10,
	unit_price: 450.5,
	price_reason: "Standard tariff",
	effective_from: "2026-06-01T00:00:00Z",
	effective_to: null,
	status: "ACTIVE",
}

const validUpdateBody = {
	unit_price: 500,
	price_reason: null,
	effective_from: "2026-06-01T00:00:00Z",
	effective_to: "2026-07-01T00:00:00Z",
}

describe("service-prices routes", () => {
	describe("GET /api/v1/clinic-settings/service-prices", () => {
		describe("Happy cases", () => {
			test("returns 200 with service_prices array and unit_price as JSON number", async () => {
				const captured: ListServicePricesRequest[] = []
				const app = makeTestApp({
					listService: {
						async execute(_ctx, req) {
							captured.push(req)
							return ok([samplePrice])
						},
					},
				})

				const res = await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices?service_catalog_id=10&status=ACTIVE"))
				expect(res.status).toBe(200)
				const body = (await res.json()) as { service_prices: Array<{ unit_price: unknown }> }
				expect(body.service_prices).toHaveLength(1)
				expect(typeof body.service_prices[0]?.unit_price).toBe("number")
				expect(body.service_prices[0]?.unit_price).toBe(450.5)
				expect(captured).toEqual([{ serviceCatalogId: 10, status: "ACTIVE" }])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid service_catalog_id, invalid status, or unknown query param", async () => {
				const app = makeTestApp({})
				expect((await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices?service_catalog_id=0"))).status).toBe(400)
				expect((await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices?service_catalog_id=01"))).status).toBe(400)
				expect((await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices?service_catalog_id=abc"))).status).toBe(400)
				expect((await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices?status=SCHEDULED"))).status).toBe(400)
				expect((await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices?extra=1"))).status).toBe(400)

				const badId = (await (await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices?service_catalog_id=0"))).json()) as {
					error_message: string
				}
				expect(badId.error_message).toBe("Invalid query parameter: 'service_catalog_id' must be a positive integer.")
			})
		})

		describe("Exception cases", () => {
			test("maps RequestAbortedError to 499 and UnexpectedError to PII-free 500", async () => {
				const abortedApp = makeTestApp({
					listService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const abortedRes = await abortedApp.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices"))
				expect(abortedRes.status).toBe(499)
				expect(await abortedRes.json()).toEqual({ error_message: "Client disconnected" })

				const failedApp = makeTestApp({
					listService: {
						async execute() {
							return err(new UnexpectedError("secret pg detail", null))
						},
					},
				})
				const failedRes = await failedApp.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices"))
				expect(failedRes.status).toBe(500)
				expect(await failedRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("POST /api/v1/clinic-settings/service-prices", () => {
		describe("Happy cases", () => {
			test("returns 201 Created with Location header and flat price object", async () => {
				const captured: CreateServicePriceRequest[] = []
				const app = makeTestApp({
					createService: {
						async execute(_ctx, req) {
							captured.push(req)
							return ok(samplePrice)
						},
					},
				})

				const res = await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, auto_close_active_overlap: false }))
				expect(res.status).toBe(201)
				expect(res.headers.get("location")).toBe("/api/v1/clinic-settings/service-prices/101")
				const body = (await res.json()) as { id: number; unit_price: number }
				expect(body.id).toBe(101)
				expect(body.unit_price).toBe(450.5)
				expect(captured[0]?.autoCloseActiveOverlap).toBe(false)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects string-typed integers, missing required fields, malformed dates, and unknown properties with 400", async () => {
				const app = makeTestApp({})
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, service_catalog_id: "10" }))).status).toBe(400)
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, service_catalog_id: 1.5 }))).status).toBe(400)
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, unit_price: "100" }))).status).toBe(400)
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, effective_from: "not-a-date" }))).status).toBe(400)
				expect(
					(await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, effective_from: "2026-06-01T00:00:00" }))).status
				).toBe(400)
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, status: "ENDED" }))).status).toBe(400)
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", { ...validCreateBody, unknown: true }))).status).toBe(400)

				const { effective_to: _omit, ...missingEffectiveTo } = validCreateBody
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", missingEffectiveTo))).status).toBe(400)
				const { effective_from: _omitFrom, ...missingEffectiveFrom } = validCreateBody
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", missingEffectiveFrom))).status).toBe(400)
				const { status: _omitStatus, ...missingStatus } = validCreateBody
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", missingStatus))).status).toBe(400)
			})

			test("maps NotFoundError to 404, ConflictError to 409, and DomainValidationError to 422", async () => {
				for (const [error, expectedStatus] of [
					[new NotFoundError("Service catalog not found."), 404],
					[new ConflictError("An active service price overlaps this effective period.", null), 409],
					[new DomainValidationError("Field 'effective_to' must be after 'effective_from'."), 422],
				] as const) {
					const app = makeTestApp({
						createService: {
							async execute() {
								return err(error)
							},
						},
					})
					const res = await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", validCreateBody))
					expect(res.status).toBe(expectedStatus)
					expect(await res.json()).toEqual({ error_message: error.message })
				}
			})
		})

		describe("Exception cases", () => {
			test("maps RequestAbortedError to 499 and UnexpectedError to PII-free 500", async () => {
				const abortedApp = makeTestApp({
					createService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const abortedRes = await abortedApp.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", validCreateBody))
				expect(abortedRes.status).toBe(499)
				expect(await abortedRes.json()).toEqual({ error_message: "Client disconnected" })

				const failedApp = makeTestApp({
					createService: {
						async execute() {
							return err(new UnexpectedError("secret pg detail", null))
						},
					},
				})
				const failedRes = await failedApp.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", validCreateBody))
				expect(failedRes.status).toBe(500)
				expect(await failedRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("PUT /api/v1/clinic-settings/service-prices/:id", () => {
		describe("Happy cases", () => {
			test("returns 204 No Content and forwards parsed id and explicit fields", async () => {
				const captured: UpdateServicePriceRequest[] = []
				const app = makeTestApp({
					updateService: {
						async execute(_ctx, req) {
							captured.push(req)
							return ok(undefined)
						},
					},
				})

				const res = await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", validUpdateBody))
				expect(res.status).toBe(204)
				expect(captured).toEqual([
					{
						id: 101,
						unitPrice: 500,
						priceReason: null,
						effectiveFrom: "2026-06-01T00:00:00Z",
						effectiveTo: "2026-07-01T00:00:00Z",
					},
				])
			})
		})

		describe("Unhappy cases", () => {
			test("rejects bad path id, missing required keys, and unknown extra fields with 400", async () => {
				const app = makeTestApp({})
				expect((await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/0", validUpdateBody))).status).toBe(400)
				expect((await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/abc", validUpdateBody))).status).toBe(400)
				expect((await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", { ...validUpdateBody, extra: 1 }))).status).toBe(400)

				const { price_reason: _omit, ...missingReason } = validUpdateBody
				expect((await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", missingReason))).status).toBe(400)
				const { unit_price: _omitUnitPrice, ...missingUnitPrice } = validUpdateBody
				expect((await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", missingUnitPrice))).status).toBe(400)
				const { effective_from: _omitEffectiveFrom, ...missingEffectiveFrom } = validUpdateBody
				expect((await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", missingEffectiveFrom))).status).toBe(400)
				const { effective_to: _omitEffectiveTo, ...missingEffectiveTo } = validUpdateBody
				expect((await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", missingEffectiveTo))).status).toBe(400)
			})

			test("maps 404, 409, and 422 errors verbatim", async () => {
				for (const [error, expectedStatus] of [
					[new NotFoundError("Service price not found."), 404],
					[new ConflictError("Only DRAFT service prices can be edited.", null), 409],
					[new DomainValidationError("Field 'unit_price' must have at most 2 decimal places."), 422],
				] as const) {
					const app = makeTestApp({
						updateService: {
							async execute() {
								return err(error)
							},
						},
					})
					const res = await app.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", validUpdateBody))
					expect(res.status).toBe(expectedStatus)
					expect(await res.json()).toEqual({ error_message: error.message })
				}
			})
		})

		describe("Exception cases", () => {
			test("maps RequestAbortedError to 499 and UnexpectedError to PII-free 500", async () => {
				const abortedApp = makeTestApp({
					updateService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const abortedRes = await abortedApp.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", validUpdateBody))
				expect(abortedRes.status).toBe(499)
				expect(await abortedRes.json()).toEqual({ error_message: "Client disconnected" })

				const failedApp = makeTestApp({
					updateService: {
						async execute() {
							return err(new UnexpectedError("secret pg detail", null))
						},
					},
				})
				const failedRes = await failedApp.handle(jsonRequest("PUT", "/api/v1/clinic-settings/service-prices/101", validUpdateBody))
				expect(failedRes.status).toBe(500)
				expect(await failedRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("PATCH /api/v1/clinic-settings/service-prices/:id", () => {
		describe("Happy cases", () => {
			test("returns 204 No Content and forwards status and optional auto_close_active_overlap", async () => {
				const captured: TransitionServicePriceStatusRequest[] = []
				const app = makeTestApp({
					transitionService: {
						async execute(_ctx, req) {
							captured.push(req)
							return ok(undefined)
						},
					},
				})

				const res = await app.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/101", { status: "ACTIVE", auto_close_active_overlap: false }))
				expect(res.status).toBe(204)
				expect(captured).toEqual([{ id: 101, status: "ACTIVE", autoCloseActiveOverlap: false }])
			})
		})

		describe("Unhappy cases", () => {
			test("rejects bad path id, missing status, DRAFT target status, and unknown fields with 400", async () => {
				const app = makeTestApp({})
				expect((await app.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/0", { status: "ACTIVE" }))).status).toBe(400)
				expect((await app.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/101", {}))).status).toBe(400)
				expect((await app.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/101", { status: "DRAFT" }))).status).toBe(400)
				expect((await app.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/101", { status: "ACTIVE", extra: true }))).status).toBe(400)
			})

			test("maps 404, 409, and 422 errors verbatim", async () => {
				for (const [error, expectedStatus] of [
					[new NotFoundError("Service price not found."), 404],
					[new ConflictError("Terminal service prices cannot transition to another status.", null), 409],
					[new DomainValidationError("Future-scheduled ACTIVE service prices cannot transition to ENDED; cancel instead."), 422],
				] as const) {
					const app = makeTestApp({
						transitionService: {
							async execute() {
								return err(error)
							},
						},
					})
					const res = await app.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/101", { status: "ENDED" }))
					expect(res.status).toBe(expectedStatus)
					expect(await res.json()).toEqual({ error_message: error.message })
				}
			})
		})

		describe("Exception cases", () => {
			test("maps RequestAbortedError to 499 and UnexpectedError to PII-free 500", async () => {
				const abortedApp = makeTestApp({
					transitionService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const abortedRes = await abortedApp.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/101", { status: "ENDED" }))
				expect(abortedRes.status).toBe(499)
				expect(await abortedRes.json()).toEqual({ error_message: "Client disconnected" })

				const failedApp = makeTestApp({
					transitionService: {
						async execute() {
							return err(new UnexpectedError("secret pg detail", null))
						},
					},
				})
				const failedRes = await failedApp.handle(jsonRequest("PATCH", "/api/v1/clinic-settings/service-prices/101", { status: "ENDED" }))
				expect(failedRes.status).toBe(500)
				expect(await failedRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("Auth guard", () => {
		describe("Unhappy cases", () => {
			test("rejects unauthenticated requests with 401 when authEnforce is true", async () => {
				const app = makeTestApp({
					authGuard: {
						nodeEnv: "production",
						authEnforce: true,
						allowedOrigins: ["http://localhost:3000"],
						cookieOptions: { secure: true, domain: null },
						authenticateSession: {
							async execute() {
								return err(new UnauthorizedError("Authentication required."))
							},
						},
					},
				})

				const withOrigin = (method: string, path: string, body?: unknown) =>
					new Request(`http://localhost${path}`, {
						method: method,
						headers: { origin: "http://localhost:3000", ...(body === undefined ? {} : { "content-type": "application/json" }) },
						body: body === undefined ? undefined : JSON.stringify(body),
					})

				expect((await app.handle(jsonRequest("GET", "/api/v1/clinic-settings/service-prices"))).status).toBe(401)
				expect((await app.handle(jsonRequest("POST", "/api/v1/clinic-settings/service-prices", validCreateBody))).status).toBe(403)
				expect((await app.handle(withOrigin("POST", "/api/v1/clinic-settings/service-prices", validCreateBody))).status).toBe(401)
				expect((await app.handle(withOrigin("PUT", "/api/v1/clinic-settings/service-prices/101", validUpdateBody))).status).toBe(401)
				expect((await app.handle(withOrigin("PATCH", "/api/v1/clinic-settings/service-prices/101", { status: "CANCELLED" }))).status).toBe(401)
			})
		})
	})
})
