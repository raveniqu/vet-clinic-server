import { describe, expect, test } from "bun:test"
import { err, ok } from "neverthrow"

import { createApp } from "src/app"
import { ConflictError, DomainValidationError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import { createEmergencyRegistrationRoutes } from "./routes"
import type { RegisterEmergencyRequest, RegisterEmergencyUseCase } from "./use-case/command/register-emergency/register-emergency.service"

function makeTestApp(service: RegisterEmergencyUseCase) {
	return createApp({
		nodeEnv: "test",
		corsOrigins: ["http://localhost:3000"],
		emergencyRegistrationRoutes: createEmergencyRegistrationRoutes({
			registerEmergencyService: service,
		}),
	})
}

function makeValidPayload(overrides: Record<string, unknown> = {}) {
	return {
		prefix: "MR",
		first_name: "สมชาย",
		phone_no: "0812345678",
		pet_name: "มะลิ",
		pet_species_id: 1,
		...overrides,
	}
}

function postEmergency(app: ReturnType<typeof makeTestApp>, body: unknown, signal?: AbortSignal) {
	return app.handle(
		new Request("http://localhost/api/v1/emergency-registrations", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: typeof body === "string" ? body : JSON.stringify(body),
			signal: signal,
		})
	)
}

describe("POST /api/v1/emergency-registrations", () => {
	describe("Happy cases", () => {
		test("returns 201 Created with { owner_id, pet_id }, no Location header, and security headers", async () => {
			const capturedReqs: RegisterEmergencyRequest[] = []
			const app = makeTestApp({
				async execute(_ctx, req) {
					capturedReqs.push(req)
					return ok({ ownerId: 42, petId: 99 })
				},
			})

			const res = await postEmergency(app, makeValidPayload())

			expect(res.status).toBe(201)
			expect(res.headers.get("location")).toBeNull()
			expect(res.headers.get("x-content-type-options")).toBe("nosniff")
			expect(res.headers.get("x-frame-options")).toBe("DENY")
			expect(res.headers.get("referrer-policy")).toBe("no-referrer")
			expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'")
			expect(res.headers.get("cache-control")).toBe("no-store")
			expect(await res.json()).toEqual({ owner_id: 42, pet_id: 99 })
			expect(capturedReqs).toEqual([
				{
					prefix: "MR",
					firstName: "สมชาย",
					phoneNo: "0812345678",
					petName: "มะลิ",
					petSpeciesId: 1,
				},
			])
		})
	})

	describe("Unhappy cases", () => {
		test("returns 400 Bad Request on malformed JSON", async () => {
			const app = makeTestApp({
				async execute() {
					return ok({ ownerId: 1, petId: 1 })
				},
			})

			const res = await postEmergency(app, "{invalid-json")

			expect(res.status).toBe(400)
			expect(await res.json()).toEqual({ error_message: "Malformed JSON request body" })
		})

		test("returns 400 Bad Request on unknown properties (additionalProperties: false)", async () => {
			const app = makeTestApp({
				async execute() {
					return ok({ ownerId: 1, petId: 1 })
				},
			})

			const res = await postEmergency(app, makeValidPayload({ last_name: "ใจดี" }))

			expect(res.status).toBe(400)
		})

		test("returns 400 Bad Request on JURISTIC prefix, invalid species id, or missing required fields", async () => {
			const app = makeTestApp({
				async execute() {
					return ok({ ownerId: 1, petId: 1 })
				},
			})

			for (const badPayload of [
				makeValidPayload({ prefix: "COMMERCIAL" }),
				makeValidPayload({ pet_species_id: 0 }),
				makeValidPayload({ pet_species_id: -5 }),
				makeValidPayload({ pet_species_id: 1.5 }),
				makeValidPayload({ pet_species_id: "1" }),
				makeValidPayload({ first_name: "" }),
				{ prefix: "MR", first_name: "สมชาย" },
			]) {
				const res = await postEmergency(app, badPayload)
				expect(res.status).toBe(400)
			}
		})

		test("returns 422 Unprocessable Entity on DomainValidationError", async () => {
			const app = makeTestApp({
				async execute() {
					return err(new DomainValidationError("Pet species not found."))
				},
			})

			const res = await postEmergency(app, makeValidPayload({ pet_species_id: 999 }))

			expect(res.status).toBe(422)
			expect(await res.json()).toEqual({ error_message: "Pet species not found." })
		})

		test("returns 409 Conflict on active phone_no ConflictError", async () => {
			const app = makeTestApp({
				async execute() {
					return err(new ConflictError("An active owner with this phone_no already exists.", "uniq_owners_phone_no_live"))
				},
			})

			const res = await postEmergency(app, makeValidPayload())

			expect(res.status).toBe(409)
			expect(await res.json()).toEqual({ error_message: "An active owner with this phone_no already exists." })
		})
	})

	describe("Exception cases", () => {
		test("returns 499 Client disconnected when RequestAbortedError is returned", async () => {
			const app = makeTestApp({
				async execute() {
					return err(new RequestAbortedError("Request aborted", "client-disconnect"))
				},
			})

			const controller = new AbortController()
			controller.abort("client-disconnect")
			const res = await postEmergency(app, makeValidPayload(), controller.signal)

			expect(res.status).toBe(499)
			expect(await res.json()).toEqual({ error_message: "Client disconnected" })
		})

		test("returns 500 Internal Server Error without leaking raw DB cause", async () => {
			const app = makeTestApp({
				async execute() {
					return err(new UnexpectedError("duplicate key value violates unique constraint", { detail: "PII_SECRET_0812345678" }))
				},
			})

			const res = await postEmergency(app, makeValidPayload())

			expect(res.status).toBe(500)
			const body = await res.json()
			expect(body).toEqual({ error_message: "Internal Server Error" })
			expect(JSON.stringify(body)).not.toContain("PII_SECRET")
		})
	})
})
