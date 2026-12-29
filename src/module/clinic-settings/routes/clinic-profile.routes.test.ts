import { describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { type LogRecord, configure, reset } from "@logtape/logtape"
import { err, ok } from "neverthrow"

import { createApp } from "src/app"
import { DomainValidationError, NotFoundError, RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import { createClinicSettingsRoutes } from "src/module/clinic-settings/routes"
import type { UpdateClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import {
	type UpdateClinicProfileRequest,
	UpdateClinicProfileService,
	type UpdateClinicProfileUseCase,
} from "src/module/clinic-settings/use-case/command/update-clinic-profile/update-clinic-profile.service"
import type { GetClinicBusinessHoursUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import type { GetClinicProfileResult, GetClinicProfileUseCase } from "src/module/clinic-settings/use-case/query/get-clinic-profile/get-clinic-profile.service"
import type { AuthGuardDeps } from "src/shared/http/auth-plugin"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { createClinicBusinessHoursRoutes } from "./clinic-business-hours.routes"
import { createClinicProfileRoutes } from "./clinic-profile.routes"
import { unusedServiceCatalogsRoutes, unusedServiceCategoriesRoutes, unusedServicePricesRoutes } from "./clinic-settings-routes.test-helper"

const sampleProfile: GetClinicProfileResult = {
	id: 1,
	clinicName: "Siam Vet Clinic",
	licenseNo: "LIC-123",
	taxId: "0105560012345",
	isVatRegistered: true,
	vatRate: 7,
	phoneNo: "0812345678",
	lineOaId: "@siamvet",
	addressLine: "123 Sukhumvit Rd",
	subdistrict: "Khlong Toei Nuea",
	district: "Watthana",
	province: "Bangkok",
	postalCode: "10110",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-02T00:00:00.000Z",
}

function makeValidPutPayload(overrides: Record<string, unknown>): Record<string, unknown> {
	return {
		clinic_name: "Siam Vet Clinic",
		license_no: "LIC-123",
		tax_id: "0105560012345",
		is_vat_registered: true,
		vat_rate: 7,
		phone_no: "0812345678",
		line_oa_id: "@siamvet",
		address_line: "123 Sukhumvit Rd",
		subdistrict: "Khlong Toei Nuea",
		district: "Watthana",
		province: "Bangkok",
		postal_code: "10110",
		...overrides,
	}
}

const unusedGetService: GetClinicProfileUseCase = {
	async execute() {
		return ok(sampleProfile)
	},
}

const unusedUpdateService: UpdateClinicProfileUseCase = {
	async execute() {
		return ok(undefined)
	},
}

const unusedGetBusinessHoursService: GetClinicBusinessHoursUseCase = {
	async execute() {
		return ok([])
	},
}

const unusedUpdateBusinessHoursService: UpdateClinicBusinessHoursUseCase = {
	async execute() {
		return ok(undefined)
	},
}

function makeTestApp(options: {
	readonly getService?: GetClinicProfileUseCase
	readonly updateService?: UpdateClinicProfileUseCase
	readonly authGuard?: AuthGuardDeps
}) {
	return createApp({
		nodeEnv: options.authGuard?.nodeEnv ?? "test",
		corsOrigins: ["http://localhost:3000"],
		authGuard: options.authGuard,
		clinicSettingsRoutes: createClinicSettingsRoutes({
			profileRoutes: createClinicProfileRoutes({
				getClinicProfileService: options.getService ?? unusedGetService,
				updateClinicProfileService: options.updateService ?? unusedUpdateService,
			}),
			businessHoursRoutes: createClinicBusinessHoursRoutes({
				getClinicBusinessHoursService: unusedGetBusinessHoursService,
				updateClinicBusinessHoursService: unusedUpdateBusinessHoursService,
			}),
			serviceCategoriesRoutes: unusedServiceCategoriesRoutes,
			serviceCatalogsRoutes: unusedServiceCatalogsRoutes,
			servicePricesRoutes: unusedServicePricesRoutes,
		}),
	})
}

function makePutRequest(id: string, body: unknown, headers: Record<string, string>): Request {
	return new Request(`http://localhost/api/v1/clinic-settings/${id}/profile`, {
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

describe("Clinic settings routes", () => {
	describe("GET /api/v1/clinic-settings/profile", () => {
		describe("Happy cases", () => {
			test("returns 200 flat JSON object with snake_case keys and security headers", async () => {
				const app = makeTestApp({})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/profile"))

				expect(response.status).toBe(200)
				expect(response.headers.get("x-content-type-options")).toBe("nosniff")
				expect(await response.json()).toEqual({
					id: 1,
					clinic_name: "Siam Vet Clinic",
					license_no: "LIC-123",
					tax_id: "0105560012345",
					is_vat_registered: true,
					vat_rate: 7,
					phone_no: "0812345678",
					line_oa_id: "@siamvet",
					address_line: "123 Sukhumvit Rd",
					subdistrict: "Khlong Toei Nuea",
					district: "Watthana",
					province: "Bangkok",
					postal_code: "10110",
					created_at: "2026-01-01T00:00:00.000Z",
					updated_at: "2026-01-02T00:00:00.000Z",
				})
			})
		})

		describe("Unhappy cases", () => {
			test("returns 404 when clinic profile row does not exist", async () => {
				const app = makeTestApp({
					getService: {
						async execute() {
							return err(new NotFoundError("Clinic profile not found."))
						},
					},
				})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/profile"))

				expect(response.status).toBe(404)
				expect((await response.json()) as ErrorResponseBody).toEqual({
					error_message: "Clinic profile not found.",
				})
			})

			test("returns 401 when auth guard enforces session and cookie is missing or invalid", async () => {
				const app = makeTestApp({
					authGuard: {
						nodeEnv: "production",
						authEnforce: true,
						allowedOrigins: ["https://clinic.example.com"],
						cookieOptions: { secure: true, domain: null },
						authenticateSession: {
							async execute() {
								return err(new UnauthorizedError("Invalid session"))
							},
						},
					},
				})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/profile"))

				expect(response.status).toBe(401)
				expect(await response.json()).toEqual({ error_message: "Unauthorized" })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError", async () => {
				const app = makeTestApp({
					getService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})

				const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/profile"))

				expect(response.status).toBe(499)
				expect(await response.json()).toEqual({ error_message: "Client disconnected" })
			})

			test("returns 500 without leaking raw cause or internals on UnexpectedError", async () => {
				await captureErrorLogs(async (logs) => {
					const secretCause = { detail: "sensitive-tax-id-0105560012345" }
					const app = makeTestApp({
						getService: {
							async execute() {
								return err(new UnexpectedError("DB exploded", secretCause))
							},
						},
					})

					const response = await app.handle(new Request("http://localhost/api/v1/clinic-settings/profile"))

					expect(response.status).toBe(500)
					expect(await response.json()).toEqual({ error_message: "Internal Server Error" })
					const serializedLogs = JSON.stringify(logs)
					expect(serializedLogs).not.toContain("sensitive-tax-id-0105560012345")
				})
			})
		})
	})

	describe("PUT /api/v1/clinic-settings/:id/profile", () => {
		describe("Happy cases", () => {
			test("returns 204 and passes mapped camelCase request to service", async () => {
				const captured: { value: UpdateClinicProfileRequest | null } = { value: null }
				const app = makeTestApp({
					updateService: {
						async execute(_ctx, req) {
							captured.value = req
							return ok(undefined)
						},
					},
				})

				const response = await app.handle(makePutRequest("1", makeValidPutPayload({}), {}))

				expect(response.status).toBe(204)
				expect(await response.text()).toBe("")
				expect(captured.value).toEqual({
					id: 1,
					clinicName: "Siam Vet Clinic",
					licenseNo: "LIC-123",
					taxId: "0105560012345",
					isVatRegistered: true,
					vatRate: 7,
					phoneNo: "0812345678",
					lineOaId: "@siamvet",
					addressLine: "123 Sukhumvit Rd",
					subdistrict: "Khlong Toei Nuea",
					district: "Watthana",
					province: "Bangkok",
					postalCode: "10110",
				})
			})

			test("allows blank/whitespace strings on patterned nullable fields and clinic_name through wire validation", async () => {
				const captured: { value: UpdateClinicProfileRequest | null } = { value: null }
				const app = makeTestApp({
					updateService: {
						async execute(_ctx, req) {
							captured.value = req
							return ok(undefined)
						},
					},
				})

				const response = await app.handle(
					makePutRequest(
						"1",
						makeValidPutPayload({
							tax_id: "   ",
							phone_no: "",
							postal_code: " \t ",
							is_vat_registered: false,
							vat_rate: null,
						}),
						{}
					)
				)

				expect(response.status).toBe(204)
				expect(captured.value?.taxId).toBe("   ")
				expect(captured.value?.phoneNo).toBe("")
				expect(captured.value?.postalCode).toBe(" \t ")
				expect(captured.value?.vatRate).toBeNull()
			})

			test("allows authenticated ADMIN and RECEPTIONIST requests under enforced auth guard with valid Origin", async () => {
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
						makePutRequest("1", makeValidPutPayload({}), {
							cookie: "session_id=valid-token",
							origin: "https://clinic.example.com",
						})
					)

					expect(response.status).toBe(204)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid :id path parameter", async () => {
				const app = makeTestApp({})

				for (const badId of ["0", "-1", "abc", "1.5", "01", "99999999999999999999"]) {
					const response = await app.handle(makePutRequest(badId, makeValidPutPayload({}), {}))
					expect(response.status).toBe(400)
				}
			})

			test("returns 400 when any required key is missing or unknown extra key is provided", async () => {
				const app = makeTestApp({})

				const { postal_code: _omitted, ...missingKey } = makeValidPutPayload({})
				const missingRes = await app.handle(makePutRequest("1", missingKey, {}))
				expect(missingRes.status).toBe(400)

				const extraKey = makeValidPutPayload({ unexpected_field: "nope" })
				const extraRes = await app.handle(makePutRequest("1", extraKey, {}))
				expect(extraRes.status).toBe(400)
			})

			test("returns 400 on malformed non-blank tax_id, phone_no, postal_code, or non-numeric vat_rate", async () => {
				const app = makeTestApp({})

				const badPayloads = [
					makeValidPutPayload({ tax_id: "12345" }),
					makeValidPutPayload({ phone_no: "081-234-5678" }),
					makeValidPutPayload({ postal_code: "1011A" }),
					makeValidPutPayload({ vat_rate: "7" }),
				]

				for (const payload of badPayloads) {
					const response = await app.handle(makePutRequest("1", payload, {}))
					expect(response.status).toBe(400)
				}
			})

			test("returns 403 in production when Origin header is missing or disallowed", async () => {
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

				const response = await app.handle(
					makePutRequest("1", makeValidPutPayload({}), {
						cookie: "session_id=valid-token",
						origin: "https://evil.example.com",
					})
				)

				expect(response.status).toBe(403)
			})

			test("returns 422 when domain validation fails (e.g., blank clinic_name or invalid vat_rate)", async () => {
				const app = makeTestApp({
					updateService: {
						async execute() {
							return err(new DomainValidationError("Field 'clinic_name' cannot be blank."))
						},
					},
				})

				const response = await app.handle(makePutRequest("1", makeValidPutPayload({ clinic_name: "   " }), {}))

				expect(response.status).toBe(422)
				expect(await response.json()).toEqual({ error_message: "Field 'clinic_name' cannot be blank." })
			})

			test("returns 422 via domain validation when is_vat_registered is true with null vat_rate or invalid vat_rate range/precision", async () => {
				let uowCalled = false
				const realService = new UpdateClinicProfileService({
					async run() {
						uowCalled = true
						return ok(undefined as never)
					},
				})
				const app = makeTestApp({ updateService: realService })

				const cases = [
					{ payload: makeValidPutPayload({ is_vat_registered: true, vat_rate: null }), message: "Field 'vat_rate' is required when 'is_vat_registered' is true." },
					{ payload: makeValidPutPayload({ is_vat_registered: true, vat_rate: -0.01 }), message: "Field 'vat_rate' must be between 0 and 100." },
					{ payload: makeValidPutPayload({ is_vat_registered: true, vat_rate: 100.01 }), message: "Field 'vat_rate' must be between 0 and 100." },
					{ payload: makeValidPutPayload({ is_vat_registered: true, vat_rate: 7.123 }), message: "Field 'vat_rate' must have at most 2 decimal places." },
				]

				for (const item of cases) {
					const response = await app.handle(makePutRequest("1", item.payload, {}))
					expect(response.status).toBe(422)
					expect(await response.json()).toEqual({ error_message: item.message })
				}
				expect(uowCalled).toBe(false)
			})

			test("returns 404 when clinic profile id is not found", async () => {
				const app = makeTestApp({
					updateService: {
						async execute() {
							return err(new NotFoundError("Clinic profile not found."))
						},
					},
				})

				const response = await app.handle(makePutRequest("99", makeValidPutPayload({}), {}))

				expect(response.status).toBe(404)
				expect(await response.json()).toEqual({ error_message: "Clinic profile not found." })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError", async () => {
				const app = makeTestApp({
					updateService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})

				const response = await app.handle(makePutRequest("1", makeValidPutPayload({}), {}))

				expect(response.status).toBe(499)
				expect(await response.json()).toEqual({ error_message: "Client disconnected" })
			})

			test("returns 500 without leaking raw cause on UnexpectedError", async () => {
				await captureErrorLogs(async (logs) => {
					const secretCause = { detail: "sensitive-tax-id-0105560012345" }
					const app = makeTestApp({
						updateService: {
							async execute() {
								return err(new UnexpectedError("update crashed", secretCause))
							},
						},
					})

					const response = await app.handle(makePutRequest("1", makeValidPutPayload({}), {}))

					expect(response.status).toBe(500)
					expect(await response.json()).toEqual({ error_message: "Internal Server Error" })
					const serializedLogs = JSON.stringify(logs)
					expect(serializedLogs).not.toContain("sensitive-tax-id-0105560012345")
				})
			})
		})
	})
})
