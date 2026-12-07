import { describe, expect, test } from "bun:test"
import { Elysia } from "elysia"
import { err, ok } from "neverthrow"

import { DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RecordPetWeightUseCase } from "src/module/pet/use-case/command/record-pet-weight/record-pet-weight.service"
import type { ListPetWeightsUseCase } from "src/module/pet/use-case/query/list-pet-weights/list-pet-weights.service"
import { newErrorPlugin } from "src/shared/http/error-plugin"
import { createPetWeightRoutes } from "./pet-weight.routes"

function makeTestApp(overrides: {
	readonly listPetWeightsService?: ListPetWeightsUseCase
	readonly recordPetWeightService?: RecordPetWeightUseCase
}) {
	const defaultList: ListPetWeightsUseCase = {
		async execute() {
			return ok({
				weights: [
					{
						id: 10,
						weightKg: 4.25,
						measuredAt: "2026-12-07T08:00:00.000Z",
						createdAt: "2026-12-07T08:00:00.000Z",
					},
				],
			})
		},
	}

	const defaultRecord: RecordPetWeightUseCase = {
		async execute() {
			return ok({ id: 99 })
		},
	}

	return new Elysia({ normalize: false }).use(newErrorPlugin()).use(
		createPetWeightRoutes({
			listPetWeightsService: overrides.listPetWeightsService ?? defaultList,
			recordPetWeightService: overrides.recordPetWeightService ?? defaultRecord,
		})
	)
}

describe("PetWeightRoutes", () => {
	describe("GET /api/v1/pets/:id/weights", () => {
		describe("Happy cases", () => {
			test("returns 200 with weight history list", async () => {
				const app = makeTestApp({})

				const res = await app.handle(new Request("http://localhost/api/v1/pets/42/weights"))

				expect(res.status).toBe(200)
				expect(await res.json()).toEqual({
					weights: [
						{
							id: 10,
							weight_kg: 4.25,
							measured_at: "2026-12-07T08:00:00.000Z",
							created_at: "2026-12-07T08:00:00.000Z",
						},
					],
				})
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid path id without calling service", async () => {
				let calls = 0
				const app = makeTestApp({
					listPetWeightsService: {
						async execute() {
							calls += 1
							return ok({ weights: [] })
						},
					},
				})

				for (const badId of ["0", "-1", "01", "abc", "9007199254740992"]) {
					const res = await app.handle(new Request(`http://localhost/api/v1/pets/${badId}/weights`))
					expect(res.status).toBe(400)
					const body = (await res.json()) as { error_message: string }
					expect(typeof body.error_message).toBe("string")
				}
				expect(calls).toBe(0)
			})

			test("returns 404 when pet is not found", async () => {
				const app = makeTestApp({
					listPetWeightsService: {
						async execute() {
							return err(new NotFoundError("Pet not found."))
						},
					},
				})

				const res = await app.handle(new Request("http://localhost/api/v1/pets/42/weights"))

				expect(res.status).toBe(404)
				expect(await res.json()).toEqual({ error_message: "Pet not found." })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on client abort and 500 on unexpected error", async () => {
				const abortApp = makeTestApp({
					listPetWeightsService: {
						async execute() {
							return err(new RequestAbortedError("Request aborted", null))
						},
					},
				})
				const failApp = makeTestApp({
					listPetWeightsService: {
						async execute() {
							return err(new UnexpectedError("boom", null))
						},
					},
				})

				const abortRes = await abortApp.handle(new Request("http://localhost/api/v1/pets/42/weights"))
				const failRes = await failApp.handle(new Request("http://localhost/api/v1/pets/42/weights"))

				expect(abortRes.status).toBe(499)
				expect(await abortRes.json()).toEqual({ error_message: "Client disconnected" })
				expect(failRes.status).toBe(500)
				expect(await failRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("POST /api/v1/pets/:id/weights", () => {
		describe("Happy cases", () => {
			test("returns 201 with created id for valid payload and blank measured_at", async () => {
				const received: Array<{ petId: number; weightKg: number; measuredAt?: string | null }> = []
				const app = makeTestApp({
					recordPetWeightService: {
						async execute(_ctx, req) {
							received.push(req)
							return ok({ id: 77 })
						},
					},
				})

				const res = await app.handle(
					new Request("http://localhost/api/v1/pets/42/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: 5.5, measured_at: "   " }),
					})
				)

				expect(res.status).toBe(201)
				expect(await res.json()).toEqual({ id: 77 })
				expect(received).toEqual([{ petId: 42, weightKg: 5.5, measuredAt: "   " }])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on unknown properties, malformed measured_at, or invalid path id without calling service", async () => {
				let calls = 0
				const app = makeTestApp({
					recordPetWeightService: {
						async execute() {
							calls += 1
							return ok({ id: 1 })
						},
					},
				})

				const unknownFieldRes = await app.handle(
					new Request("http://localhost/api/v1/pets/42/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: 5.5, extra: true }),
					})
				)
				const badDateRes = await app.handle(
					new Request("http://localhost/api/v1/pets/42/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: 5.5, measured_at: "not-a-date" }),
					})
				)
				const badIdRes = await app.handle(
					new Request("http://localhost/api/v1/pets/0/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: 5.5 }),
					})
				)

				expect(unknownFieldRes.status).toBe(400)
				expect(badDateRes.status).toBe(400)
				expect(badIdRes.status).toBe(400)
				expect(calls).toBe(0)
			})

			test("returns 422 on DomainValidationError and 404 on NotFoundError", async () => {
				const validationApp = makeTestApp({
					recordPetWeightService: {
						async execute() {
							return err(new DomainValidationError("Weight must be positive."))
						},
					},
				})
				const notFoundApp = makeTestApp({
					recordPetWeightService: {
						async execute() {
							return err(new NotFoundError("Pet not found."))
						},
					},
				})

				const valRes = await validationApp.handle(
					new Request("http://localhost/api/v1/pets/42/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: -1 }),
					})
				)
				const nfRes = await notFoundApp.handle(
					new Request("http://localhost/api/v1/pets/42/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: 4.5 }),
					})
				)

				expect(valRes.status).toBe(422)
				expect(await valRes.json()).toEqual({ error_message: "Weight must be positive." })
				expect(nfRes.status).toBe(404)
				expect(await nfRes.json()).toEqual({ error_message: "Pet not found." })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on client abort and 500 on unexpected error", async () => {
				const abortApp = makeTestApp({
					recordPetWeightService: {
						async execute() {
							return err(new RequestAbortedError("Request aborted", null))
						},
					},
				})
				const failApp = makeTestApp({
					recordPetWeightService: {
						async execute() {
							return err(new UnexpectedError("db down", null))
						},
					},
				})

				const abortRes = await abortApp.handle(
					new Request("http://localhost/api/v1/pets/42/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: 4.5 }),
					})
				)
				const failRes = await failApp.handle(
					new Request("http://localhost/api/v1/pets/42/weights", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ new_weight_kg: 4.5 }),
					})
				)

				expect(abortRes.status).toBe(499)
				expect(await abortRes.json()).toEqual({ error_message: "Client disconnected" })
				expect(failRes.status).toBe(500)
				expect(await failRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})
})
