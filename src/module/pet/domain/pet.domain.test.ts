import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { Pet, type PetDbSnapshot, type RegisterPetInput, type UpdatePetProfileInput } from "./pet.domain"

const TODAY = "2026-12-07"

function makeRegisterInput(overrides: Partial<RegisterPetInput> = {}): RegisterPetInput {
	return {
		ownerId: 10,
		name: "Milo",
		speciesId: 1,
		breedId: 2,
		sex: "MALE",
		reproductiveStatus: "NEUTERED",
		dateOfBirth: "2024-05-01",
		isEstimatedDateOfBirth: false,
		color: "Golden",
		temperament: "DOCILE",
		initialAllergyHistory: "None",
		initialMedicalHistory: "Vaccinated",
		microchipNumber: "900118001234567",
		registrationWeightKg: 12.345,
		...overrides,
	}
}

function makeSnapshot(overrides: Partial<PetDbSnapshot> = {}): PetDbSnapshot {
	return {
		id: 1,
		code: "PET-202612-AB0001",
		ownerId: 10,
		name: "Milo",
		speciesId: 1,
		breedId: 2,
		sex: "MALE",
		reproductiveStatus: "NEUTERED",
		dateOfBirth: "2024-05-01",
		isEstimatedDateOfBirth: false,
		color: "Golden",
		temperament: "DOCILE",
		initialAllergyHistory: "None",
		initialMedicalHistory: "Vaccinated",
		microchipNumber: "900118001234567",
		status: "ACTIVE",
		...overrides,
	}
}

function makeUpdateInput(overrides: Partial<UpdatePetProfileInput> = {}): UpdatePetProfileInput {
	return {
		ownerId: 10,
		name: "Milo",
		speciesId: 1,
		breedId: 2,
		sex: "MALE",
		reproductiveStatus: "NEUTERED",
		dateOfBirth: "2024-05-01",
		isEstimatedDateOfBirth: false,
		color: "Golden",
		temperament: "DOCILE",
		microchipNumber: "900118001234567",
		...overrides,
	}
}

describe("Pet", () => {
	describe("registerNew", () => {
		describe("Happy cases", () => {
			test("registers a new pet with trimmed fields and ACTIVE status", () => {
				const res = Pet.registerNew(
					makeRegisterInput({
						name: "  Milo  ",
						color: "  Golden  ",
						initialAllergyHistory: "  Peanuts  ",
						initialMedicalHistory: "  Healthy  ",
						microchipNumber: " 900118001234567 ",
					}),
					{ todayBangkokIso: TODAY }
				)

				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value.status).toBe("ACTIVE")
					expect(res.value.name).toBe("Milo")
					expect(res.value.color).toBe("Golden")
					expect(res.value.initialAllergyHistory).toBe("Peanuts")
					expect(res.value.initialMedicalHistory).toBe("Healthy")
					expect(res.value.microchipNumber).toBe("900118001234567")
					expect(res.value.registrationWeightKg).toBe(12.345)
				}
			})

			test("coerces blank and whitespace-only nullable string fields to null", () => {
				const res = Pet.registerNew(
					makeRegisterInput({
						dateOfBirth: "   ",
						isEstimatedDateOfBirth: false,
						color: "",
						initialAllergyHistory: " \t ",
						initialMedicalHistory: "",
						microchipNumber: "   ",
						registrationWeightKg: null,
					}),
					{ todayBangkokIso: TODAY }
				)

				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value.dateOfBirth).toBeNull()
					expect(res.value.color).toBeNull()
					expect(res.value.initialAllergyHistory).toBeNull()
					expect(res.value.initialMedicalHistory).toBeNull()
					expect(res.value.microchipNumber).toBeNull()
					expect(res.value.registrationWeightKg).toBeNull()
				}
			})

			test("accepts date_of_birth equal to today in Bangkok and boundary weights", () => {
				const minRes = Pet.registerNew(makeRegisterInput({ dateOfBirth: TODAY, registrationWeightKg: 0.001 }), { todayBangkokIso: TODAY })
				const maxRes = Pet.registerNew(makeRegisterInput({ dateOfBirth: "2024-02-29", registrationWeightKg: 9999.999 }), { todayBangkokIso: TODAY })

				expect(minRes.isOk()).toBe(true)
				expect(maxRes.isOk()).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects blank or whitespace-only name", () => {
				const res = Pet.registerNew(makeRegisterInput({ name: "   " }), { todayBangkokIso: TODAY })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects impossible calendar date_of_birth", () => {
				const res = Pet.registerNew(makeRegisterInput({ dateOfBirth: "2025-02-29" }), { todayBangkokIso: TODAY })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects future date_of_birth in Bangkok", () => {
				const res = Pet.registerNew(makeRegisterInput({ dateOfBirth: "2026-12-08" }), { todayBangkokIso: TODAY })

				expect(res.isErr()).toBe(true)
				if (res.isErr()) {
					expect(res.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects is_estimated_date_of_birth=true when date_of_birth is null or blank", () => {
				const resNull = Pet.registerNew(makeRegisterInput({ dateOfBirth: null, isEstimatedDateOfBirth: true }), { todayBangkokIso: TODAY })
				const resBlank = Pet.registerNew(makeRegisterInput({ dateOfBirth: "  ", isEstimatedDateOfBirth: true }), { todayBangkokIso: TODAY })

				expect(resNull.isErr()).toBe(true)
				expect(resBlank.isErr()).toBe(true)
			})

			test("rejects invalid registration_weight_kg (<=0, >9999.999, >3 decimals)", () => {
				for (const badWeight of [0, -1, 10000, 9999.9991, 1.2345, Number.NaN, Number.POSITIVE_INFINITY]) {
					const res = Pet.registerNew(makeRegisterInput({ registrationWeightKg: badWeight }), { todayBangkokIso: TODAY })
					expect(res.isErr()).toBe(true)
				}
			})
		})
	})

	describe("planProfileUpdate", () => {
		describe("Happy cases", () => {
			test("returns hasChanges=false on total no-op", () => {
				const pet = Pet.fromPetDb(makeSnapshot())
				const validated = Pet.validateProfileUpdateInput(makeUpdateInput(), { todayBangkokIso: TODAY })
				expect(validated.isOk()).toBe(true)
				if (validated.isOk()) {
					const plan = pet.planProfileUpdate(validated.value)
					expect(plan.hasChanges).toBe(false)
					expect(plan.columns).toEqual({})
				}
			})

			test("returns only changed editable columns and coerces blank strings to null", () => {
				const pet = Pet.fromPetDb(makeSnapshot())
				const validated = Pet.validateProfileUpdateInput(
					makeUpdateInput({
						name: "  Milo Jr  ",
						color: "   ",
						microchipNumber: "",
					}),
					{ todayBangkokIso: TODAY }
				)
				expect(validated.isOk()).toBe(true)
				if (validated.isOk()) {
					const plan = pet.planProfileUpdate(validated.value)
					expect(plan.hasChanges).toBe(true)
					expect(plan.columns).toEqual({
						name: "Milo Jr",
						color: null,
						microchipNumber: null,
					})
				}
			})

			test("coerces blank dateOfBirth to null and plans change from non-null dateOfBirth", () => {
				const pet = Pet.fromPetDb(makeSnapshot({ dateOfBirth: "2024-05-01" }))
				const validated = Pet.validateProfileUpdateInput(
					makeUpdateInput({
						dateOfBirth: "   ",
					}),
					{ todayBangkokIso: TODAY }
				)
				expect(validated.isOk()).toBe(true)
				if (validated.isOk()) {
					const plan = pet.planProfileUpdate(validated.value)
					expect(plan.hasChanges).toBe(true)
					expect(plan.columns).toEqual({
						dateOfBirth: null,
					})
				}
			})
		})
	})

	describe("planStatusUpdate", () => {
		describe("Happy cases", () => {
			test("returns hasChanges=false when status is unchanged", () => {
				const pet = Pet.fromPetDb(makeSnapshot({ status: "DECEASED" }))
				const plan = pet.planStatusUpdate("DECEASED")
				expect(plan).toEqual({ hasChanges: false, status: "DECEASED" })
			})

			test("allows reversible transitions across all 5 states", () => {
				const pet = Pet.fromPetDb(makeSnapshot({ status: "DECEASED" }))
				const plan = pet.planStatusUpdate("ACTIVE")
				expect(plan).toEqual({ hasChanges: true, status: "ACTIVE" })
			})
		})
	})
})
