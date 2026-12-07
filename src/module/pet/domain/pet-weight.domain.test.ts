import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { PetWeight } from "./pet-weight.domain"

const NOW = new Date("2026-12-07T10:00:00.000Z")

describe("PetWeight", () => {
	describe("recordNew", () => {
		describe("Happy cases", () => {
			test("records a valid weight with omitted measuredAt defaulting to null", () => {
				const result = PetWeight.recordNew({ petId: 42, weightKg: 4.5 }, NOW)

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.petId).toBe(42)
					expect(result.value.weightKg).toBe(4.5)
					expect(result.value.measuredAt).toBeNull()
				}
			})

			test("accepts boundary weights 0.001, 0.29, and 9999.999", () => {
				for (const weightKg of [0.001, 0.29, 9999.999]) {
					const result = PetWeight.recordNew({ petId: 1, weightKg: weightKg, measuredAt: null }, NOW)

					expect(result.isOk()).toBe(true)
					if (result.isOk()) {
						expect(result.value.weightKg).toBe(weightKg)
					}
				}
			})

			test("coerces blank and whitespace-only measuredAt to null", () => {
				for (const measuredAt of ["", "   ", "\t\n "]) {
					const result = PetWeight.recordNew({ petId: 1, weightKg: 5, measuredAt: measuredAt }, NOW)

					expect(result.isOk()).toBe(true)
					if (result.isOk()) {
						expect(result.value.measuredAt).toBeNull()
					}
				}
			})

			test("accepts backdated and equal-to-now RFC 3339 measuredAt values", () => {
				const past = PetWeight.recordNew({ petId: 1, weightKg: 3.25, measuredAt: "2026-12-06T09:30:00+07:00" }, NOW)
				const exact = PetWeight.recordNew({ petId: 1, weightKg: 3.25, measuredAt: "2026-12-07T10:00:00.000Z" }, NOW)

				expect(past.isOk()).toBe(true)
				if (past.isOk()) {
					expect(past.value.measuredAt?.toISOString()).toBe("2026-12-06T02:30:00.000Z")
				}
				expect(exact.isOk()).toBe(true)
				if (exact.isOk()) {
					expect(exact.value.measuredAt?.toISOString()).toBe("2026-12-07T10:00:00.000Z")
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects weight <= 0 or non-finite", () => {
				for (const weightKg of [0, -1, -0.001, Number.NaN, Number.POSITIVE_INFINITY]) {
					const result = PetWeight.recordNew({ petId: 1, weightKg: weightKg }, NOW)

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
					}
				}
			})

			test("rejects weight > 9999.999", () => {
				const result = PetWeight.recordNew({ petId: 1, weightKg: 10000 }, NOW)

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects weight with more than 3 decimal places", () => {
				for (const weightKg of [1.2345, 0.0001, 5.1234]) {
					const result = PetWeight.recordNew({ petId: 1, weightKg: weightKg }, NOW)

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
					}
				}
			})

			test("rejects future measuredAt after clock.now()", () => {
				const result = PetWeight.recordNew({ petId: 1, weightKg: 4.2, measuredAt: "2026-12-07T10:00:00.001Z" }, NOW)

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects impossible calendar or malformed measuredAt", () => {
				for (const measuredAt of ["2026-02-30T10:00:00Z", "not-a-date", "2026-12-07"]) {
					const result = PetWeight.recordNew({ petId: 1, weightKg: 4.2, measuredAt: measuredAt }, NOW)

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
					}
				}
			})
		})
	})
})
