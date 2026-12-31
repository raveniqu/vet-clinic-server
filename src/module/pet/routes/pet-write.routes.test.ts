import { describe, expect, mock, test } from "bun:test"
import { Elysia } from "elysia"
import { type Result, err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import { newErrorPlugin } from "src/shared/http/error-plugin"
import type { DeletePetError } from "../use-case/command/delete-pet/delete-pet.service"
import type { RegisterPetError, RegisterPetResult } from "../use-case/command/register-pet/register-pet.service"
import type { UpdatePetStatusError } from "../use-case/command/update-pet-status/update-pet-status.service"
import type { UpdatePetError } from "../use-case/command/update-pet/update-pet.service"
import { type PetWriteRoutesDeps, createPetWriteRoutes } from "./pet-write.routes"

function makeValidRegisterBody(overrides: Record<string, unknown> = {}) {
	return {
		owner_id: 10,
		name: "Milo",
		species_id: 1,
		breed_id: 2,
		sex: "MALE",
		reproductive_status: "NEUTERED",
		date_of_birth: "2024-05-01",
		is_estimated_date_of_birth: false,
		color: "Golden",
		temperament: "DOCILE",
		initial_allergy_history: null,
		initial_medical_history: null,
		microchip_number: "900118001234567",
		registration_weight_kg: 5.5,
		...overrides,
	}
}

function makeValidUpdateBody(overrides: Record<string, unknown> = {}) {
	return {
		owner_id: 10,
		name: "Milo",
		species_id: 1,
		breed_id: 2,
		sex: "MALE",
		reproductive_status: "NEUTERED",
		date_of_birth: "2024-05-01",
		is_estimated_date_of_birth: false,
		color: "Golden",
		temperament: "DOCILE",
		microchip_number: "900118001234567",
		...overrides,
	}
}

function makeTestApp(overrides: Partial<PetWriteRoutesDeps> = {}) {
	const registerSpy = mock(async () => ok({ id: 99 }) as Result<RegisterPetResult, RegisterPetError>)
	const updateSpy = mock(async () => ok(undefined) as Result<void, UpdatePetError>)
	const updateStatusSpy = mock(async () => ok(undefined) as Result<void, UpdatePetStatusError>)
	const deleteSpy = mock(async () => ok(undefined) as Result<void, DeletePetError>)

	const app = new Elysia({ normalize: false }).use(newErrorPlugin()).use(
		createPetWriteRoutes({
			registerPetService: { execute: registerSpy },
			updatePetService: { execute: updateSpy },
			updatePetStatusService: { execute: updateStatusSpy },
			deletePetService: { execute: deleteSpy },
			...overrides,
		})
	)

	return {
		app: app,
		registerSpy: registerSpy,
		updateSpy: updateSpy,
		updateStatusSpy: updateStatusSpy,
		deleteSpy: deleteSpy,
	}
}

function jsonRequest(method: string, path: string, body?: unknown): Request {
	return new Request(`http://localhost${path}`, {
		method: method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
}

describe("createPetWriteRoutes", () => {
	describe("POST /api/v1/pets", () => {
		describe("Happy cases", () => {
			test("returns 201 Created with { id } and Location header", async () => {
				const { app, registerSpy } = makeTestApp()

				const res = await app.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody()))

				expect(res.status).toBe(201)
				expect(res.headers.get("location")).toBe("/api/v1/pets/99")
				expect(await res.json()).toEqual({ id: 99 })
				expect(registerSpy).toHaveBeenCalledTimes(1)
			})

			test("allows blank/whitespace nullable strings through wire validation", async () => {
				const { app, registerSpy } = makeTestApp()

				const res = await app.handle(
					jsonRequest(
						"POST",
						"/api/v1/pets",
						makeValidRegisterBody({
							date_of_birth: "   ",
							microchip_number: "",
							color: "  ",
							initial_allergy_history: "",
							initial_medical_history: " ",
						})
					)
				)

				expect(res.status).toBe(201)
				expect(registerSpy).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on unknown property or malformed non-blank date/microchip without calling service", async () => {
				const { app, registerSpy } = makeTestApp()

				const unknownField = await app.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody({ extra: true })))
				const badDob = await app.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody({ date_of_birth: "not-a-date" })))
				const badChip = await app.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody({ microchip_number: "12345" })))

				expect(unknownField.status).toBe(400)
				expect(badDob.status).toBe(400)
				expect(badChip.status).toBe(400)
				expect(registerSpy).not.toHaveBeenCalled()
			})

			test("returns 400 on numeric-string IDs without calling service", async () => {
				const { app, registerSpy } = makeTestApp()

				for (const override of [{ owner_id: "10" }, { species_id: "1" }, { breed_id: "2" }]) {
					const res = await app.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody(override)))
					expect(res.status).toBe(400)
				}
				expect(registerSpy).not.toHaveBeenCalled()
			})

			test("maps DomainValidationError to 422 and ConflictError to 409", async () => {
				const app422 = makeTestApp({
					registerPetService: { execute: async () => err(new DomainValidationError("Bad name")) },
				}).app
				const app409 = makeTestApp({
					registerPetService: { execute: async () => err(new ConflictError("Duplicate microchip", "uq_pets_microchip_number")) },
				}).app

				const res422 = await app422.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody({ name: "   " })))
				const res409 = await app409.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody()))

				expect(res422.status).toBe(422)
				expect(await res422.json()).toEqual({ error_message: "Bad name" })
				expect(res409.status).toBe(409)
				expect(await res409.json()).toEqual({ error_message: "Duplicate microchip" })
			})
		})

		describe("Exception cases", () => {
			test("maps RequestAbortedError to 499 and UnexpectedError to 500", async () => {
				const app499 = makeTestApp({
					registerPetService: { execute: async () => err(new RequestAbortedError("Request aborted", null)) },
				}).app
				const app500 = makeTestApp({
					registerPetService: { execute: async () => err(new UnexpectedError("DB exploded", null)) },
				}).app

				const res499 = await app499.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody()))
				const res500 = await app500.handle(jsonRequest("POST", "/api/v1/pets", makeValidRegisterBody()))

				expect(res499.status).toBe(499)
				expect(res500.status).toBe(500)
				expect(await res500.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("PUT /api/v1/pets/:id", () => {
		describe("Happy cases", () => {
			test("returns 204 No Content on valid update", async () => {
				const { app, updateSpy } = makeTestApp()

				const res = await app.handle(jsonRequest("PUT", "/api/v1/pets/12", makeValidUpdateBody()))

				expect(res.status).toBe(204)
				expect(updateSpy).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid :id or unknown fields without calling service", async () => {
				const { app, updateSpy } = makeTestApp()

				const badId = await app.handle(jsonRequest("PUT", "/api/v1/pets/0", makeValidUpdateBody()))
				const badIdAlpha = await app.handle(jsonRequest("PUT", "/api/v1/pets/abc", makeValidUpdateBody()))
				const extraField = await app.handle(jsonRequest("PUT", "/api/v1/pets/12", makeValidUpdateBody({ status: "ACTIVE" })))

				expect(badId.status).toBe(400)
				expect(badIdAlpha.status).toBe(400)
				expect(extraField.status).toBe(400)
				expect(updateSpy).not.toHaveBeenCalled()
			})

			test("returns 400 on numeric-string IDs without calling service", async () => {
				const { app, updateSpy } = makeTestApp()

				for (const override of [{ owner_id: "10" }, { species_id: "1" }, { breed_id: "2" }]) {
					const res = await app.handle(jsonRequest("PUT", "/api/v1/pets/12", makeValidUpdateBody(override)))
					expect(res.status).toBe(400)
				}
				expect(updateSpy).not.toHaveBeenCalled()
			})

			test("maps NotFoundError to 404, DomainValidationError to 422, ConflictError to 409", async () => {
				const app404 = makeTestApp({ updatePetService: { execute: async () => err(new NotFoundError("Pet not found.")) } }).app
				const app422 = makeTestApp({ updatePetService: { execute: async () => err(new DomainValidationError("Invalid")) } }).app
				const app409 = makeTestApp({ updatePetService: { execute: async () => err(new ConflictError("Duplicate", "uq_pets_microchip_number")) } }).app

				expect((await app404.handle(jsonRequest("PUT", "/api/v1/pets/12", makeValidUpdateBody()))).status).toBe(404)
				expect((await app422.handle(jsonRequest("PUT", "/api/v1/pets/12", makeValidUpdateBody()))).status).toBe(422)
				expect((await app409.handle(jsonRequest("PUT", "/api/v1/pets/12", makeValidUpdateBody()))).status).toBe(409)
			})
		})
	})

	describe("PATCH /api/v1/pets/:id", () => {
		describe("Happy cases", () => {
			test("returns 204 No Content on valid status patch", async () => {
				const { app, updateStatusSpy } = makeTestApp()

				const res = await app.handle(jsonRequest("PATCH", "/api/v1/pets/12", { status: "DECEASED" }))

				expect(res.status).toBe(204)
				expect(updateStatusSpy).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid status enum, unknown property, or invalid :id", async () => {
				const { app, updateStatusSpy } = makeTestApp()

				expect((await app.handle(jsonRequest("PATCH", "/api/v1/pets/12", { status: "UNKNOWN_STATUS" }))).status).toBe(400)
				expect((await app.handle(jsonRequest("PATCH", "/api/v1/pets/12", { status: "ACTIVE", extra: 1 }))).status).toBe(400)
				expect((await app.handle(jsonRequest("PATCH", "/api/v1/pets/01", { status: "ACTIVE" }))).status).toBe(400)
				expect(updateStatusSpy).not.toHaveBeenCalled()
			})

			test("maps NotFoundError to 404", async () => {
				const { app } = makeTestApp({
					updatePetStatusService: { execute: async () => err(new NotFoundError("Pet not found.")) },
				})

				const res = await app.handle(jsonRequest("PATCH", "/api/v1/pets/12", { status: "INACTIVE" }))
				expect(res.status).toBe(404)
			})
		})
	})

	describe("DELETE /api/v1/pets/:id", () => {
		describe("Happy cases", () => {
			test("returns 204 No Content", async () => {
				const { app, deleteSpy } = makeTestApp()

				const res = await app.handle(jsonRequest("DELETE", "/api/v1/pets/12"))

				expect(res.status).toBe(204)
				expect(deleteSpy).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid :id without calling service", async () => {
				const { app, deleteSpy } = makeTestApp()

				const res = await app.handle(jsonRequest("DELETE", "/api/v1/pets/-1"))

				expect(res.status).toBe(400)
				expect(deleteSpy).not.toHaveBeenCalled()
			})
		})
	})
})
