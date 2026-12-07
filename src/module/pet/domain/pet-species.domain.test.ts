import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { PetBreed, PetSpecies } from "./pet-species.domain"

describe("PetSpecies", () => {
	describe("registerNew", () => {
		describe("Happy cases", () => {
			test("trims species_code preserving casing and sets EXOTIC + isCustom=true", () => {
				const result = PetSpecies.registerNew({ code: "  Sugar Glider  " })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.id).toBeNull()
					expect(result.value.code).toBe("Sugar Glider")
					expect(result.value.group).toBe("EXOTIC")
					expect(result.value.isCustom).toBe(true)
				}
			})

			test("accepts Thai species_code up to 30 characters", () => {
				const thaiCode = "ชูก้าไกลเดอร์"
				const result = PetSpecies.registerNew({ code: ` ${thaiCode} ` })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.code).toBe(thaiCode)
				}
			})

			test("accepts species_code with exact 30 characters", () => {
				const exact = "a".repeat(30)
				const result = PetSpecies.registerNew({ code: exact })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.code).toBe(exact)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects empty species_code", () => {
				const result = PetSpecies.registerNew({ code: "" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects whitespace-only species_code", () => {
				const result = PetSpecies.registerNew({ code: "   \t\n  " })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects species_code exceeding 30 characters", () => {
				const result = PetSpecies.registerNew({ code: "a".repeat(31) })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})
		})
	})
})

describe("PetBreed", () => {
	describe("registerNew", () => {
		describe("Happy cases", () => {
			test("trims breed_code preserving casing and sets isCustom=true", () => {
				const result = PetBreed.registerNew({ speciesId: 1, code: "  Golden Retriever  " })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.id).toBeNull()
					expect(result.value.speciesId).toBe(1)
					expect(result.value.code).toBe("Golden Retriever")
					expect(result.value.isCustom).toBe(true)
				}
			})

			test("accepts Thai breed_code and exact 150 characters", () => {
				const exact = "ก".repeat(150)
				const result = PetBreed.registerNew({ speciesId: 2, code: exact })

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.code).toBe(exact)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects non-positive speciesId", () => {
				const result = PetBreed.registerNew({ speciesId: 0, code: "Poodle" })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects blank or whitespace-only breed_code", () => {
				const result = PetBreed.registerNew({ speciesId: 1, code: "   " })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects breed_code exceeding 150 characters", () => {
				const result = PetBreed.registerNew({ speciesId: 1, code: "a".repeat(151) })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})
		})
	})
})
