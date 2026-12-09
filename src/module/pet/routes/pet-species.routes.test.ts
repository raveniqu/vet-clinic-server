import { describe, expect, test } from "bun:test"
import { Elysia } from "elysia"
import { err, ok } from "neverthrow"

import { ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import { newErrorPlugin } from "src/shared/http/error-plugin"
import { type PetSpeciesRoutesDeps, createPetSpeciesRoutes } from "./pet-species.routes"

function createTestApp(overrides: Partial<PetSpeciesRoutesDeps>) {
	const deps: PetSpeciesRoutesDeps = {
		listPetSpeciesService: {
			async execute() {
				return ok({ species: [] })
			},
		},
		createPetSpeciesService: {
			async execute() {
				return ok({ id: 1 })
			},
		},
		listPetBreedsService: {
			async execute() {
				return ok({ breeds: [] })
			},
		},
		createPetBreedService: {
			async execute() {
				return ok({ id: 1 })
			},
		},
		...overrides,
	}

	return new Elysia({ normalize: false }).use(newErrorPlugin()).use(createPetSpeciesRoutes(deps))
}

describe("PetSpeciesRoutes", () => {
	describe("GET /api/v1/pet-species", () => {
		describe("Happy cases", () => {
			test("returns 200 with mapped species_code and ISO created_at", async () => {
				const createdAt = new Date("2026-01-01T00:00:00.000Z")
				const app = createTestApp({
					listPetSpeciesService: {
						async execute() {
							return ok({ species: [{ id: 1, code: "DOG", createdAt: createdAt }] })
						},
					},
				})

				const res = await app.handle(new Request("http://localhost/api/v1/pet-species"))
				expect(res.status).toBe(200)
				expect(await res.json()).toEqual({
					species: [{ id: 1, species_code: "DOG", created_at: "2026-01-01T00:00:00.000Z" }],
				})
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError and 500 on UnexpectedError", async () => {
				const abortedApp = createTestApp({
					listPetSpeciesService: {
						async execute() {
							return err(new RequestAbortedError("aborted", null))
						},
					},
				})
				const abortedRes = await abortedApp.handle(new Request("http://localhost/api/v1/pet-species"))
				expect(abortedRes.status).toBe(499)
				expect(await abortedRes.json()).toEqual({ error_message: "Client disconnected" })

				const errApp = createTestApp({
					listPetSpeciesService: {
						async execute() {
							return err(new UnexpectedError("boom", null))
						},
					},
				})
				const errRes = await errApp.handle(new Request("http://localhost/api/v1/pet-species"))
				expect(errRes.status).toBe(500)
				expect(await errRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("POST /api/v1/pet-species", () => {
		describe("Happy cases", () => {
			test("returns 201 with created id", async () => {
				const app = createTestApp({
					createPetSpeciesService: {
						async execute() {
							return ok({ id: 7 })
						},
					},
				})

				const res = await app.handle(
					new Request("http://localhost/api/v1/pet-species", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ species_code: "Sugar Glider" }),
					})
				)
				expect(res.status).toBe(201)
				expect(await res.json()).toEqual({ id: 7 })
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on > 30 chars, unknown fields, or malformed JSON", async () => {
				const app = createTestApp({})

				const tooLong = await app.handle(
					new Request("http://localhost/api/v1/pet-species", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ species_code: "a".repeat(31) }),
					})
				)
				expect(tooLong.status).toBe(400)

				const unknownField = await app.handle(
					new Request("http://localhost/api/v1/pet-species", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ species_code: "Rabbit", extra: true }),
					})
				)
				expect(unknownField.status).toBe(400)

				const badJson = await app.handle(
					new Request("http://localhost/api/v1/pet-species", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: "{invalid",
					})
				)
				expect(badJson.status).toBe(400)
			})

			test("returns 422 on DomainValidationError and 409 on ConflictError", async () => {
				const validationApp = createTestApp({
					createPetSpeciesService: {
						async execute() {
							return err(new DomainValidationError("species_code must not be blank."))
						},
					},
				})
				const validationRes = await validationApp.handle(
					new Request("http://localhost/api/v1/pet-species", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ species_code: "   " }),
					})
				)
				expect(validationRes.status).toBe(422)
				expect(await validationRes.json()).toEqual({ error_message: "species_code must not be blank." })

				const conflictApp = createTestApp({
					createPetSpeciesService: {
						async execute() {
							return err(new ConflictError("Pet species code already exists.", "uq_pet_species_code_lower"))
						},
					},
				})
				const conflictRes = await conflictApp.handle(
					new Request("http://localhost/api/v1/pet-species", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ species_code: "DOG" }),
					})
				)
				expect(conflictRes.status).toBe(409)
				expect(await conflictRes.json()).toEqual({ error_message: "Pet species code already exists." })
			})
		})
	})

	describe("GET /api/v1/pet-species/:species_id/breeds", () => {
		describe("Happy cases", () => {
			test("returns 200 with mapped breed_code and ISO created_at", async () => {
				const createdAt = new Date("2026-01-02T00:00:00.000Z")
				const app = createTestApp({
					listPetBreedsService: {
						async execute() {
							return ok({ breeds: [{ id: 11, code: "Poodle", createdAt: createdAt }] })
						},
					},
				})

				const res = await app.handle(new Request("http://localhost/api/v1/pet-species/1/breeds"))
				expect(res.status).toBe(200)
				expect(await res.json()).toEqual({
					breeds: [{ id: 11, breed_code: "Poodle", created_at: "2026-01-02T00:00:00.000Z" }],
				})
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid species_id and 404 on NotFoundError", async () => {
				const app = createTestApp({
					listPetBreedsService: {
						async execute() {
							return err(new NotFoundError("Pet species not found."))
						},
					},
				})

				const badId = await app.handle(new Request("http://localhost/api/v1/pet-species/01/breeds"))
				expect(badId.status).toBe(400)

				const notFound = await app.handle(new Request("http://localhost/api/v1/pet-species/999/breeds"))
				expect(notFound.status).toBe(404)
				expect(await notFound.json()).toEqual({ error_message: "Pet species not found." })
			})
		})
	})

	describe("POST /api/v1/pet-species/:species_id/breeds", () => {
		describe("Happy cases", () => {
			test("returns 201 with created breed id", async () => {
				const app = createTestApp({
					createPetBreedService: {
						async execute() {
							return ok({ id: 25 })
						},
					},
				})

				const res = await app.handle(
					new Request("http://localhost/api/v1/pet-species/1/breeds", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ breed_code: "Shiba Inu" }),
					})
				)
				expect(res.status).toBe(201)
				expect(await res.json()).toEqual({ id: 25 })
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid species_id, > 150 chars, or unknown fields", async () => {
				const app = createTestApp({})

				const badId = await app.handle(
					new Request("http://localhost/api/v1/pet-species/abc/breeds", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ breed_code: "Poodle" }),
					})
				)
				expect(badId.status).toBe(400)

				const tooLong = await app.handle(
					new Request("http://localhost/api/v1/pet-species/1/breeds", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ breed_code: "a".repeat(151) }),
					})
				)
				expect(tooLong.status).toBe(400)

				const unknownField = await app.handle(
					new Request("http://localhost/api/v1/pet-species/1/breeds", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ breed_code: "Poodle", foo: "bar" }),
					})
				)
				expect(unknownField.status).toBe(400)
			})

			test("returns 422, 404, 409 for domain, not-found, and conflict errors", async () => {
				const app422 = createTestApp({
					createPetBreedService: {
						async execute() {
							return err(new DomainValidationError("breed_code must not be blank."))
						},
					},
				})
				const res422 = await app422.handle(
					new Request("http://localhost/api/v1/pet-species/1/breeds", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ breed_code: "   " }),
					})
				)
				expect(res422.status).toBe(422)

				const app404 = createTestApp({
					createPetBreedService: {
						async execute() {
							return err(new NotFoundError("Pet species not found."))
						},
					},
				})
				const res404 = await app404.handle(
					new Request("http://localhost/api/v1/pet-species/999/breeds", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ breed_code: "Poodle" }),
					})
				)
				expect(res404.status).toBe(404)

				const app409 = createTestApp({
					createPetBreedService: {
						async execute() {
							return err(new ConflictError("Pet breed code already exists for this species.", "uq_pet_breeds_species_code"))
						},
					},
				})
				const res409 = await app409.handle(
					new Request("http://localhost/api/v1/pet-species/1/breeds", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ breed_code: "Poodle" }),
					})
				)
				expect(res409.status).toBe(409)
			})
		})
	})
})
