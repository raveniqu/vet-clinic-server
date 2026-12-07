import { describe, expect, mock, test } from "bun:test"
import { Elysia } from "elysia"
import { err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { newErrorPlugin } from "src/shared/http/error-plugin"
import type { GetPetByIdResponse } from "../contracts/pet-read.contracts"
import type { GetPetByIdRequest, GetPetByIdResult, GetPetByIdUseCase } from "../use-case/query/get-pet-by-id/get-pet-by-id.service"
import type { GetPetStatisticsResult, GetPetStatisticsUseCase } from "../use-case/query/get-pet-statistics/get-pet-statistics.service"
import type { ListPetsRequest, ListPetsResult, ListPetsUseCase } from "../use-case/query/list-pets/list-pets.service"
import { createPetReadRoutes } from "./pet-read.routes"

function makeSampleDetail(overrides: Partial<GetPetByIdResult> = {}): GetPetByIdResult {
	return {
		id: 7,
		petName: "Milo",
		petCode: "PET-202612-AB0007",
		speciesId: 1,
		speciesCode: "DOG",
		speciesGroup: "CANINE",
		breedId: 2,
		breedCode: "Poodle",
		sex: "MALE",
		dateOfBirth: "2023-05-01",
		isEstimatedDateOfBirth: false,
		reproductiveStatus: "NEUTERED",
		color: "Brown",
		temperament: "DOCILE",
		status: "ACTIVE",
		microchipNumber: "123456789012345",
		initialAllergyHistory: "Chicken",
		initialMedicalHistory: "Healthy",
		registrationWeightKg: 4.5,
		latestWeightKg: 5.25,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-02T00:00:00.000Z",
		owner: {
			id: 10,
			type: "INDIVIDUAL",
			prefix: "MR",
			firstName: "Somchai",
			lastName: "Jaidee",
			ownerCode: "OWN-202612-AB0010",
			phoneNo: "0812345678",
			lineId: "somchai.line",
			email: "somchai@example.com",
			residentialAddress: {
				id: 100,
				addressLine: "123 Sukhumvit",
				subdistrict: "Khlong Toei",
				district: "Khlong Toei",
				province: "Bangkok",
				postalCode: "10110",
			},
		},
		...overrides,
	}
}

function makeTestApp(deps?: {
	readonly listPetsService?: ListPetsUseCase
	readonly getPetStatisticsService?: GetPetStatisticsUseCase
	readonly getPetByIdService?: GetPetByIdUseCase
}) {
	const listPetsService: ListPetsUseCase = deps?.listPetsService ?? {
		execute: mock(async (_ctx: RequestContext, req: ListPetsRequest) =>
			ok<ListPetsResult>({
				page: req.page,
				limit: req.limit,
				totalItems: 0,
				totalPages: 0,
				hasNext: false,
				hasPrev: false,
				items: [],
			})
		),
	}
	const getPetStatisticsService: GetPetStatisticsUseCase = deps?.getPetStatisticsService ?? {
		execute: mock(async () => ok<GetPetStatisticsResult>({ totalPets: 0, totalDogs: 0, totalCats: 0 })),
	}
	const getPetByIdService: GetPetByIdUseCase = deps?.getPetByIdService ?? {
		execute: mock(async (_ctx: RequestContext, _req: GetPetByIdRequest) => ok(makeSampleDetail())),
	}

	return new Elysia({ normalize: false }).use(newErrorPlugin()).use(
		createPetReadRoutes({
			listPetsService: listPetsService,
			getPetStatisticsService: getPetStatisticsService,
			getPetByIdService: getPetByIdService,
		})
	)
}

describe("PetReadRoutes", () => {
	describe("GET /api/v1/pets", () => {
		describe("Happy cases", () => {
			test("returns 200 with paginated pets and default query params", async () => {
				const execute = mock(async (_ctx: RequestContext, req: ListPetsRequest) =>
					ok<ListPetsResult>({
						page: req.page,
						limit: req.limit,
						totalItems: 1,
						totalPages: 1,
						hasNext: false,
						hasPrev: false,
						items: [
							{
								id: 1,
								petName: "Milo",
								petCode: "PET-202612-AB0001",
								speciesCode: "DOG",
								breedCode: "Poodle",
								dateOfBirth: "2023-05-01",
								isEstimatedDateOfBirth: true,
								latestWeightKg: 5.25,
								reproductiveStatus: "NEUTERED",
								status: "ACTIVE",
								createdAt: "2026-12-01T00:00:00.000Z",
								owner: {
									id: 10,
									prefix: "MR",
									firstName: "Somchai",
									lastName: "Jaidee",
									phoneNo: "0812345678",
								},
							},
						],
					})
				)
				const app = makeTestApp({ listPetsService: { execute: execute } })

				const res = await app.handle(new Request("http://localhost/api/v1/pets"))
				const body = await res.json()

				expect(res.status).toBe(200)
				expect(body).toEqual({
					page: 1,
					limit: 20,
					total_items: 1,
					total_pages: 1,
					has_next: false,
					has_prev: false,
					data: [
						{
							id: 1,
							pet_name: "Milo",
							pet_code: "PET-202612-AB0001",
							species_code: "DOG",
							breed_code: "Poodle",
							date_of_birth: "2023-05-01",
							is_estimated_date_of_birth: true,
							latest_weight_kg: 5.25,
							reproductive_status: "NEUTERED",
							status: "ACTIVE",
							created_at: "2026-12-01T00:00:00.000Z",
							owner: {
								id: 10,
								prefix: "MR",
								first_name: "Somchai",
								last_name: "Jaidee",
								phone_no: "0812345678",
							},
						},
					],
				})
				expect(execute).toHaveBeenCalledTimes(1)
				expect(execute.mock.calls[0]?.[1]).toEqual({
					page: 1,
					limit: 20,
					search: null,
					ownerId: null,
					sort: "id:desc",
				})
			})

			test("parses trimmed search, owner_id, page, limit, and sort", async () => {
				const execute = mock(async (_ctx: RequestContext, req: ListPetsRequest) =>
					ok<ListPetsResult>({
						page: req.page,
						limit: req.limit,
						totalItems: 0,
						totalPages: 0,
						hasNext: false,
						hasPrev: false,
						items: [],
					})
				)
				const app = makeTestApp({ listPetsService: { execute: execute } })

				const res = await app.handle(new Request("http://localhost/api/v1/pets?page=2&limit=50&search=%20milo%20&owner_id=42&sort=id:asc"))

				expect(res.status).toBe(200)
				expect(execute.mock.calls[0]?.[1]).toEqual({
					page: 2,
					limit: 50,
					search: "milo",
					ownerId: 42,
					sort: "id:asc",
				})
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on invalid page, limit, owner_id, sort, or unknown query params without calling service", async () => {
				const execute = mock(async () =>
					ok<ListPetsResult>({
						page: 1,
						limit: 20,
						totalItems: 0,
						totalPages: 0,
						hasNext: false,
						hasPrev: false,
						items: [],
					})
				)
				const app = makeTestApp({ listPetsService: { execute: execute } })

				const invalidUrls = [
					"http://localhost/api/v1/pets?page=0",
					"http://localhost/api/v1/pets?limit=101",
					"http://localhost/api/v1/pets?owner_id=abc",
					"http://localhost/api/v1/pets?sort=name:asc",
					"http://localhost/api/v1/pets?unknown=1",
				]

				for (const url of invalidUrls) {
					const res = await app.handle(new Request(url))
					expect(res.status).toBe(400)
				}
				expect(execute).toHaveBeenCalledTimes(0)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError and 500 on UnexpectedError", async () => {
				const abortedApp = makeTestApp({
					listPetsService: { execute: mock(async () => err(new RequestAbortedError("aborted", null))) },
				})
				const abortedRes = await abortedApp.handle(new Request("http://localhost/api/v1/pets"))
				expect(abortedRes.status).toBe(499)
				expect(await abortedRes.json()).toEqual({ error_message: "Client disconnected" })

				const failedApp = makeTestApp({
					listPetsService: { execute: mock(async () => err(new UnexpectedError("db boom", null))) },
				})
				const failedRes = await failedApp.handle(new Request("http://localhost/api/v1/pets"))
				expect(failedRes.status).toBe(500)
				expect(await failedRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("GET /api/v1/pets/statistics", () => {
		describe("Happy cases", () => {
			test("returns 200 with aggregate counts and does not collide with /pets/:id", async () => {
				const getStats = mock(async () => ok({ totalPets: 10, totalDogs: 6, totalCats: 3 }))
				const getById = mock(async () => ok(makeSampleDetail()))
				const app = makeTestApp({
					getPetStatisticsService: { execute: getStats },
					getPetByIdService: { execute: getById },
				})

				const res = await app.handle(new Request("http://localhost/api/v1/pets/statistics"))
				const body = await res.json()

				expect(res.status).toBe(200)
				expect(body).toEqual({
					total_pets: 10,
					total_dogs: 6,
					total_cats: 3,
				})
				expect(getStats).toHaveBeenCalledTimes(1)
				expect(getById).toHaveBeenCalledTimes(0)
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError and 500 on UnexpectedError", async () => {
				const abortedApp = makeTestApp({
					getPetStatisticsService: { execute: mock(async () => err(new RequestAbortedError("aborted", null))) },
				})
				expect((await abortedApp.handle(new Request("http://localhost/api/v1/pets/statistics"))).status).toBe(499)

				const failedApp = makeTestApp({
					getPetStatisticsService: { execute: mock(async () => err(new UnexpectedError("db boom", null))) },
				})
				const failedRes = await failedApp.handle(new Request("http://localhost/api/v1/pets/statistics"))
				expect(failedRes.status).toBe(500)
				expect(await failedRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})

	describe("GET /api/v1/pets/:id", () => {
		describe("Happy cases", () => {
			test("returns 200 with full pet detail including juristic owner and null residential address", async () => {
				const detail = makeSampleDetail({
					breedId: null,
					breedCode: null,
					registrationWeightKg: null,
					latestWeightKg: null,
					owner: {
						id: 20,
						type: "JURISTIC",
						prefix: "COMMERCIAL",
						firstName: "Siam Pet Co.",
						lastName: null,
						ownerCode: "OWN-202612-CD0020",
						phoneNo: "0899999999",
						lineId: null,
						email: null,
						residentialAddress: null,
					},
				})
				const app = makeTestApp({
					getPetByIdService: { execute: mock(async () => ok(detail)) },
				})

				const res = await app.handle(new Request("http://localhost/api/v1/pets/7"))
				const body = (await res.json()) as GetPetByIdResponse

				expect(res.status).toBe(200)
				expect(body.id).toBe(7)
				expect(body.registration_weight_kg).toBeNull()
				expect(body.latest_weight_kg).toBeNull()
				expect(body.owner.type).toBe("JURISTIC")
				expect(body.owner.last_name).toBeNull()
				expect(body.owner.residential_address).toBeNull()
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on non-canonical pet id without calling service", async () => {
				const execute = mock(async () => ok(makeSampleDetail()))
				const app = makeTestApp({ getPetByIdService: { execute: execute } })

				for (const rawId of ["0", "-1", "01", "abc", "1.5"]) {
					const res = await app.handle(new Request(`http://localhost/api/v1/pets/${rawId}`))
					expect(res.status).toBe(400)
				}
				expect(execute).toHaveBeenCalledTimes(0)
			})

			test("returns 404 when pet is not found", async () => {
				const app = makeTestApp({
					getPetByIdService: { execute: mock(async () => err(new NotFoundError("Pet not found."))) },
				})

				const res = await app.handle(new Request("http://localhost/api/v1/pets/999"))
				expect(res.status).toBe(404)
				expect(await res.json()).toEqual({ error_message: "Pet not found." })
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError and 500 on UnexpectedError", async () => {
				const abortedApp = makeTestApp({
					getPetByIdService: { execute: mock(async () => err(new RequestAbortedError("aborted", null))) },
				})
				expect((await abortedApp.handle(new Request("http://localhost/api/v1/pets/7"))).status).toBe(499)

				const failedApp = makeTestApp({
					getPetByIdService: { execute: mock(async () => err(new UnexpectedError("db boom", null))) },
				})
				const failedRes = await failedApp.handle(new Request("http://localhost/api/v1/pets/7"))
				expect(failedRes.status).toBe(500)
				expect(await failedRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})
})
