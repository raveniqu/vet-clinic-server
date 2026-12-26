import { describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { type LogRecord, configure, reset } from "@logtape/logtape"
import { err, ok } from "neverthrow"

import { createApp } from "src/app"
import { NotFoundError, RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { ClinicBusinessHourColumnChanges, ClinicBusinessHourDbSnapshot } from "src/module/clinic-settings/domain/clinic-business-hours.domain"
import type { ClinicBusinessHoursUnitOfWorkRepos } from "src/module/clinic-settings/domain/clinic-business-hours.repo"
import { createClinicSettingsRoutes } from "src/module/clinic-settings/routes"
import { createClinicProfileRoutes } from "src/module/clinic-settings/routes/clinic-profile.routes"
import {
	type UpdateClinicBusinessHoursRequest,
	UpdateClinicBusinessHoursService,
	type UpdateClinicBusinessHoursUseCase,
} from "src/module/clinic-settings/use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import type { UpdateClinicProfileUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-profile/update-clinic-profile.service"
import type {
	GetClinicBusinessHoursResult,
	GetClinicBusinessHoursUseCase,
} from "src/module/clinic-settings/use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import type { GetClinicProfileUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-profile/get-clinic-profile.service"
import type { AuthGuardDeps } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { createClinicBusinessHoursRoutes } from "./clinic-business-hours.routes"
import { unusedServiceCatalogsRoutes, unusedServiceCategoriesRoutes, unusedServicePricesRoutes } from "./clinic-settings-routes.test-helper"

const sampleHours: GetClinicBusinessHoursResult = [1, 2, 3, 4, 5, 6, 7].map((day) => ({
	id: day,
	dayOfWeek: day,
	openTime: "09:00",
	closeTime: "18:00",
	isOpen: day <= 6,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-02T00:00:00.000Z",
}))

const unusedProfileGetService: GetClinicProfileUseCase = {
	async execute() {
		return err(new NotFoundError("Unused"))
	},
}

const unusedProfileUpdateService: UpdateClinicProfileUseCase = {
	async execute() {
		return ok(undefined)
	},
}

const defaultGetService: GetClinicBusinessHoursUseCase = {
	async execute() {
		return ok(sampleHours)
	},
}

const defaultUpdateService: UpdateClinicBusinessHoursUseCase = {
	async execute() {
		return ok(undefined)
	},
}

function makeTestApp(options: {
	readonly getService?: GetClinicBusinessHoursUseCase
	readonly updateService?: UpdateClinicBusinessHoursUseCase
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
				getClinicBusinessHoursService: options.getService ?? defaultGetService,
				updateClinicBusinessHoursService: options.updateService ?? defaultUpdateService,
			}),
			serviceCategoriesRoutes: unusedServiceCategoriesRoutes,
			serviceCatalogsRoutes: unusedServiceCatalogsRoutes,
			servicePricesRoutes: unusedServicePricesRoutes,
		}),
	})
}

function makePutRequest(body: unknown, headers: Record<string, string> = {}): Request {
	return new Request("http://localhost/api/v1/clinic-settings/business-hours", {
		method: "PUT",
		headers: {
			"content-type": "application/json",
			...headers,
		},
		body: JSON.stringify(body),
	})
}

async function captureErrorLogs(fn: (logs: LogRecord[]) => Promise<void>): Promise<void> {
	const logs: LogRecord[] = []
	await configure({
		reset: true,
		contextLocalStorage: new AsyncLocalStorage(),
		sinks: {
			mem: (record) => {
				logs.push(record)
			},
		},
		loggers: [{ category: ["app", "clinic-settings"], sinks: ["mem"], lowestLevel: "error" }],
	})

	try {
		await fn(logs)
	} finally {
		await reset()
	}
}

describe("Clinic business hours routes", () => {
	describe("GET /api/v1/clinic-settings/business-hours", () => {
		describe("Happy cases", () => {
			test("returns 200 with { business_hours: [...] } sorted with HH:mm and security headers", async () => {
				const app = makeTestApp({})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/business-hours"))

				expect(response.status).toBe(200)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				const body = (await response.json()) as { business_hours: Record<string, unknown>[] }
				expect(body.business_hours).toHaveLength(7)
				expect(body.business_hours[0]).toEqual({
					id: 1,
					day_of_week: 1,
					open_time: "09:00",
					close_time: "18:00",
					is_open: true,
					created_at: "2026-01-01T00:00:00.000Z",
					updated_at: "2026-01-02T00:00:00.000Z",
				})
				expect(body.business_hours[6]).toEqual({
					id: 7,
					day_of_week: 7,
					open_time: "09:00",
					close_time: "18:00",
					is_open: false,
					created_at: "2026-01-01T00:00:00.000Z",
					updated_at: "2026-01-02T00:00:00.000Z",
				})
			})

			test("returns 200 with empty array when unseeded", async () => {
				const app = makeTestApp({
					getService: {
						async execute() {
							return ok([])
						},
					},
				})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/business-hours"))

				expect(response.status).toBe(200)
				expect(await response.json()).toEqual({ business_hours: [] })
			})

			test("allows both ADMIN and RECEPTIONIST when auth is enforced", async () => {
				for (const role of ["ADMIN", "RECEPTIONIST"] as const) {
					const app = makeTestApp({
						authGuard: {
							nodeEnv: "production",
							authEnforce: true,
							allowedOrigins: ["https://clinic.example.com"],
							cookieOptions: { secure: true, domain: null },
							authenticateSession: {
								async execute() {
									return ok({ userId: 1, role: role })
								},
							},
						},
					})

					const response = await app.handle(
						new Request("http://localhost/api/v1/clinic-settings/business-hours", {
							headers: { cookie: "session_id=valid" },
						})
					)

					expect(response.status).toBe(200)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns 401 when auth is enforced and session is missing", async () => {
				const app = makeTestApp({
					authGuard: {
						nodeEnv: "production",
						authEnforce: true,
						allowedOrigins: ["https://clinic.example.com"],
						cookieOptions: { secure: true, domain: null },
						authenticateSession: {
							async execute() {
								return err(new UnauthorizedError("Missing session"))
							},
						},
					},
				})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/business-hours"))

				expect(response.status).toBe(401)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 when request is aborted", async () => {
				const app = makeTestApp({
					getService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/business-hours"))

				expect(response.status).toBe(499)
				expect((await response.json()) as ErrorResponseBody).toEqual({ error_message: "Client disconnected" })
			})

			test("returns 500 without leaking internal error details or PII", async () => {
				await captureErrorLogs(async (logs) => {
					const app = makeTestApp({
						getService: {
							async execute() {
								return err(new UnexpectedError("DB exploded", { detail: "secret-pii-value" }))
							},
						},
					})

					const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/business-hours"))

					expect(response.status).toBe(500)
					const body = (await response.json()) as ErrorResponseBody
					expect(body).toEqual({ error_message: "Internal Server Error" })
					expect(JSON.stringify(logs)).not.toContain("secret-pii-value")
				})
			})
		})
	})

	describe("PUT /api/v1/clinic-settings/business-hours", () => {
		describe("Happy cases", () => {
			test("returns 204 for 1-item update and forwards mapped request", async () => {
				const captured: { value: UpdateClinicBusinessHoursRequest | null } = { value: null }
				const app = makeTestApp({
					updateService: {
						async execute(_ctx, req) {
							captured.value = req
							return ok(undefined)
						},
					},
				})

				const response = await app.handle(
					makePutRequest({
						business_hours: [{ id: 2, open_time: "08:15", close_time: "19:45", is_open: false }],
					})
				)

				expect(response.status).toBe(204)
				expect(captured.value).toEqual({
					items: [{ id: 2, openTime: "08:15", closeTime: "19:45", isOpen: false }],
				})
			})

			test("returns 204 for 7-item bulk update with all days closed", async () => {
				const app = makeTestApp({})

				const response = await app.handle(
					makePutRequest({
						business_hours: [1, 2, 3, 4, 5, 6, 7].map((id) => ({
							id: id,
							open_time: "09:00",
							close_time: "18:00",
							is_open: false,
						})),
					})
				)

				expect(response.status).toBe(204)
			})

			test("returns 204 on total no-op without calling applyUpdate", async () => {
				const existingRows: readonly ClinicBusinessHourDbSnapshot[] = [
					{ id: 1, dayOfWeek: 1, openTime: "09:00", closeTime: "18:00", isOpen: true },
					{ id: 2, dayOfWeek: 2, openTime: "10:00", closeTime: "17:30", isOpen: false },
				]
				let applyUpdateCalls = 0
				const uow: UnitOfWork<ClinicBusinessHoursUnitOfWorkRepos> = {
					async run(fn) {
						return fn({
							clinicBusinessHours: {
								async findByIdsForUpdate(_ctx, ids) {
									const idSet = new Set(ids)
									return ok(existingRows.filter((r) => idSet.has(r.id)))
								},
								async applyUpdate(_ctx, _id, _changes: ClinicBusinessHourColumnChanges) {
									applyUpdateCalls++
									return ok(undefined)
								},
							},
						})
					},
				}

				const app = makeTestApp({ updateService: new UpdateClinicBusinessHoursService(uow) })

				const response = await app.handle(
					makePutRequest({
						business_hours: [
							{ id: 1, open_time: "09:00", close_time: "18:00", is_open: true },
							{ id: 2, open_time: "10:00", close_time: "17:30", is_open: false },
						],
					})
				)

				expect(response.status).toBe(204)
				expect(applyUpdateCalls).toBe(0)
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on empty array and > 7 items", async () => {
				const app = makeTestApp({})

				const emptyRes = await app.handle(makePutRequest({ business_hours: [] }))
				expect(emptyRes.status).toBe(400)

				const eightRes = await app.handle(
					makePutRequest({
						business_hours: [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({
							id: id,
							open_time: "09:00",
							close_time: "18:00",
							is_open: true,
						})),
					})
				)
				expect(eightRes.status).toBe(400)
			})

			test("returns 400 on extra unknown property including day_of_week and outer extra key (normalize: false)", async () => {
				const app = makeTestApp({})

				const dayOfWeekRes = await app.handle(
					makePutRequest({
						business_hours: [{ id: 1, day_of_week: 1, open_time: "09:00", close_time: "18:00", is_open: true }],
					})
				)
				expect(dayOfWeekRes.status).toBe(400)

				const outerExtraRes = await app.handle(
					makePutRequest({
						business_hours: [{ id: 1, open_time: "09:00", close_time: "18:00", is_open: true }],
						extra: true,
					})
				)
				expect(outerExtraRes.status).toBe(400)
			})

			test("returns 400 on missing required keys, invalid id, non-boolean is_open, and malformed times", async () => {
				const app = makeTestApp({})

				const badPayloads: unknown[] = [
					{},
					{ business_hours: null },
					{ business_hours: "nope" },
					"not-an-object",
					[],
					{ business_hours: [{ id: 1, open_time: "09:00", close_time: "18:00" }] },
					{ business_hours: [{ id: 1, open_time: "09:00", is_open: true }] },
					{ business_hours: [{ id: 0, open_time: "09:00", close_time: "18:00", is_open: true }] },
					{ business_hours: [{ id: -1, open_time: "09:00", close_time: "18:00", is_open: true }] },
					{ business_hours: [{ id: 1.5, open_time: "09:00", close_time: "18:00", is_open: true }] },
					{ business_hours: [{ id: "1", open_time: "09:00", close_time: "18:00", is_open: true }] },
					{ business_hours: [{ id: 1, open_time: "09:00", close_time: "18:00", is_open: "true" }] },
					{ business_hours: [{ id: 1, open_time: "24:00", close_time: "23:59", is_open: true }] },
					{ business_hours: [{ id: 1, open_time: "09:00", close_time: "24:00", is_open: true }] },
					{ business_hours: [{ id: 1, open_time: "", close_time: "18:00", is_open: true }] },
					{ business_hours: [{ id: 1, open_time: "09:00:00", close_time: "18:00", is_open: true }] },
				]

				for (const payload of badPayloads) {
					const res = await app.handle(makePutRequest(payload))
					expect(res.status).toBe(400)
				}
			})

			test("returns 422 via real service without opening UoW on duplicate id or close_time <= open_time (open or closed)", async () => {
				let uowCalls = 0
				const failingUow: UnitOfWork<ClinicBusinessHoursUnitOfWorkRepos> = {
					async run() {
						uowCalls++
						throw new Error("UoW must not be called on domain validation failure")
					},
				}
				const app = makeTestApp({ updateService: new UpdateClinicBusinessHoursService(failingUow) })

				const cases = [
					{
						payload: {
							business_hours: [
								{ id: 1, open_time: "09:00", close_time: "18:00", is_open: true },
								{ id: 1, open_time: "10:00", close_time: "17:00", is_open: true },
							],
						},
						expectedMessage: "Duplicate business hour id in request: 1.",
					},
					{
						payload: {
							business_hours: [{ id: 1, open_time: "18:00", close_time: "09:00", is_open: true }],
						},
						expectedMessage: "Field 'close_time' must be greater than 'open_time' for id 1.",
					},
					{
						payload: {
							business_hours: [{ id: 2, open_time: "18:00", close_time: "18:00", is_open: false }],
						},
						expectedMessage: "Field 'close_time' must be greater than 'open_time' for id 2.",
					},
				]

				for (const c of cases) {
					const res = await app.handle(makePutRequest(c.payload))
					expect(res.status).toBe(422)
					expect((await res.json()) as ErrorResponseBody).toEqual({
						error_message: c.expectedMessage,
					})
				}
				expect(uowCalls).toBe(0)
			})

			test("returns 404 on NotFoundError", async () => {
				const app = makeTestApp({
					updateService: {
						async execute() {
							return err(new NotFoundError("Clinic business hours not found for id(s): 999."))
						},
					},
				})

				const res = await app.handle(
					makePutRequest({
						business_hours: [{ id: 999, open_time: "09:00", close_time: "18:00", is_open: true }],
					})
				)

				expect(res.status).toBe(404)
				expect((await res.json()) as ErrorResponseBody).toEqual({
					error_message: "Clinic business hours not found for id(s): 999.",
				})
			})

			test("enforces CSRF origin check in production on PUT", async () => {
				const app = makeTestApp({
					authGuard: {
						nodeEnv: "production",
						authEnforce: true,
						allowedOrigins: ["https://clinic.example.com"],
						cookieOptions: { secure: true, domain: null },
						authenticateSession: {
							async execute() {
								return ok({ userId: 1, role: "ADMIN" })
							},
						},
					},
				})

				const res = await app.handle(
					makePutRequest(
						{ business_hours: [{ id: 1, open_time: "09:00", close_time: "18:00", is_open: true }] },
						{ cookie: "session_id=valid", origin: "https://evil.example" }
					)
				)

				expect(res.status).toBe(403)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 when request is aborted", async () => {
				const app = makeTestApp({
					updateService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})

				const res = await app.handle(
					makePutRequest({
						business_hours: [{ id: 1, open_time: "09:00", close_time: "18:00", is_open: true }],
					})
				)

				expect(res.status).toBe(499)
				expect((await res.json()) as ErrorResponseBody).toEqual({ error_message: "Client disconnected" })
			})

			test("returns 500 without leaking internal error details or PII", async () => {
				await captureErrorLogs(async (logs) => {
					const app = makeTestApp({
						updateService: {
							async execute() {
								return err(new UnexpectedError("DB exploded", { detail: "secret-pii-value" }))
							},
						},
					})

					const res = await app.handle(
						makePutRequest({
							business_hours: [{ id: 1, open_time: "09:00", close_time: "18:00", is_open: true }],
						})
					)

					expect(res.status).toBe(500)
					expect((await res.json()) as ErrorResponseBody).toEqual({ error_message: "Internal Server Error" })
					expect(JSON.stringify(logs)).not.toContain("secret-pii-value")
				})
			})
		})
	})
})
