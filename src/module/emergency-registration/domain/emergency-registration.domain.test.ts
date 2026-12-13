import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { EmergencyRegistration, type EmergencyRegistrationInput } from "./emergency-registration.domain"

function makeInput(overrides: Partial<EmergencyRegistrationInput> = {}): EmergencyRegistrationInput {
	return {
		prefix: "MR",
		firstName: "สมชาย",
		phoneNo: "0812345678",
		petName: "มะลิ",
		petSpeciesId: 1,
		...overrides,
	}
}

describe("EmergencyRegistration", () => {
	describe("registerNew", () => {
		describe("Happy cases", () => {
			test("creates registration and trims firstName, phoneNo, and petName", () => {
				const result = EmergencyRegistration.registerNew(
					makeInput({
						prefix: "MS",
						firstName: "  สมหญิง  ",
						phoneNo: " 089-123-4567 ",
						petName: "  ถุงเงิน ",
						petSpeciesId: 2,
					})
				)

				expect(result.isOk()).toBe(true)
				const reg = result._unsafeUnwrap()
				expect(reg.prefix).toBe("MS")
				expect(reg.firstName).toBe("สมหญิง")
				expect(reg.phoneNo).toBe("089-123-4567")
				expect(reg.petName).toBe("ถุงเงิน")
				expect(reg.petSpeciesId).toBe(2)
				expect(reg.ownerType).toBe("INDIVIDUAL")
				expect(reg.acquisitionChannel).toBe("WALK_IN")
				expect(reg.petSex).toBe("UNKNOWN")
				expect(reg.petReproductiveStatus).toBe("UNKNOWN")
				expect(reg.petTemperament).toBe("DOCILE")
				expect(reg.petStatus).toBe("ACTIVE")
				expect(reg.isEstimatedDateOfBirth).toBe(false)
			})

			test("accepts max-length boundaries for firstName (255), phoneNo (30), and petName (150)", () => {
				const result = EmergencyRegistration.registerNew(
					makeInput({
						prefix: "MRS",
						firstName: "ก".repeat(255),
						phoneNo: "0".repeat(30),
						petName: "ข".repeat(150),
						petSpeciesId: 1,
					})
				)

				expect(result.isOk()).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects blank or whitespace-only firstName with DomainValidationError", () => {
				const result = EmergencyRegistration.registerNew(makeInput({ firstName: "   \t\n " }))

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("rejects firstName exceeding 255 characters", () => {
				const result = EmergencyRegistration.registerNew(makeInput({ firstName: "ก".repeat(256) }))

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("rejects blank or whitespace-only phoneNo", () => {
				const result = EmergencyRegistration.registerNew(makeInput({ phoneNo: "   " }))

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("rejects phoneNo exceeding 30 characters", () => {
				const result = EmergencyRegistration.registerNew(makeInput({ phoneNo: "0".repeat(31) }))

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("rejects blank or whitespace-only petName", () => {
				const result = EmergencyRegistration.registerNew(makeInput({ petName: " \n " }))

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("rejects petName exceeding 150 characters", () => {
				const result = EmergencyRegistration.registerNew(makeInput({ petName: "ข".repeat(151) }))

				expect(result.isErr()).toBe(true)
				expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})

			test("rejects non-positive or non-integer petSpeciesId", () => {
				for (const badId of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
					const result = EmergencyRegistration.registerNew(makeInput({ petSpeciesId: badId }))
					expect(result.isErr()).toBe(true)
					expect(result._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				}
			})
		})
	})
})
