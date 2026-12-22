import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { ClinicProfile, type ClinicProfileDbSnapshot, DEFAULT_VAT_RATE, type UpdateClinicProfileInput } from "./clinic-profile.domain"

function makeValidInput(overrides: Partial<UpdateClinicProfileInput> = {}): UpdateClinicProfileInput {
	return {
		clinicName: "Siam Vet Clinic",
		licenseNo: "LIC-12345",
		taxId: "0105560012345",
		isVatRegistered: true,
		vatRate: 7,
		phoneNo: "021234567",
		lineOaId: "@siamvet",
		addressLine: "123 Sukhumvit Rd",
		subdistrict: "Khlong Toei Nuea",
		district: "Watthana",
		province: "Bangkok",
		postalCode: "10110",
		...overrides,
	}
}

function makeSnapshot(overrides: Partial<ClinicProfileDbSnapshot> = {}): ClinicProfileDbSnapshot {
	return {
		id: 1,
		clinicName: "Vet Clinic",
		licenseNo: null,
		taxId: null,
		isVatRegistered: false,
		vatRate: DEFAULT_VAT_RATE,
		phoneNo: null,
		lineOaId: null,
		addressLine: null,
		subdistrict: null,
		district: null,
		province: null,
		postalCode: null,
		...overrides,
	}
}

describe("ClinicProfile", () => {
	describe("validateUpdate", () => {
		describe("Happy cases", () => {
			test("trims all string fields and accepts valid VAT-registered profile", () => {
				const result = ClinicProfile.validateUpdate(
					makeValidInput({
						clinicName: "  Siam Vet Clinic  ",
						licenseNo: "  LIC-12345  ",
						taxId: "0105560012345",
						isVatRegistered: true,
						vatRate: 7.25,
						phoneNo: "0812345678",
						lineOaId: "  @siamvet  ",
						addressLine: "  123 Sukhumvit Rd  ",
						subdistrict: "  Khlong Toei Nuea  ",
						district: "  Watthana  ",
						province: "  Bangkok  ",
						postalCode: "10110",
					})
				)

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value).toEqual({
						clinicName: "Siam Vet Clinic",
						licenseNo: "LIC-12345",
						taxId: "0105560012345",
						isVatRegistered: true,
						vatRate: 7.25,
						phoneNo: "0812345678",
						lineOaId: "@siamvet",
						addressLine: "123 Sukhumvit Rd",
						subdistrict: "Khlong Toei Nuea",
						district: "Watthana",
						province: "Bangkok",
						postalCode: "10110",
					})
				}
			})

			test("coerces blank and whitespace-only nullable string fields to null and allows null taxId even when VAT-registered", () => {
				const result = ClinicProfile.validateUpdate(
					makeValidInput({
						licenseNo: "   ",
						taxId: "",
						isVatRegistered: true,
						vatRate: 7,
						phoneNo: " \t ",
						lineOaId: "",
						addressLine: "   ",
						subdistrict: "",
						district: "   ",
						province: "",
						postalCode: "   ",
					})
				)

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.licenseNo).toBeNull()
					expect(result.value.taxId).toBeNull()
					expect(result.value.phoneNo).toBeNull()
					expect(result.value.lineOaId).toBeNull()
					expect(result.value.addressLine).toBeNull()
					expect(result.value.subdistrict).toBeNull()
					expect(result.value.district).toBeNull()
					expect(result.value.province).toBeNull()
					expect(result.value.postalCode).toBeNull()
				}
			})

			test("accepts 0 and 100 VAT rates and normalizes -0 to 0", () => {
				for (const [input, expected] of [
					[0, 0],
					[-0, 0],
					[100, 100],
					[100.0, 100],
					[0.05, 0.05],
				] as const) {
					const result = ClinicProfile.validateUpdate(makeValidInput({ isVatRegistered: true, vatRate: input }))
					expect(result.isOk()).toBe(true)
					if (result.isOk()) {
						expect(Object.is(result.value.vatRate, expected)).toBe(true)
					}
				}
			})

			test("normalizes vatRate to default 7.00 when isVatRegistered is false for null or valid rate", () => {
				for (const input of [null, 0, 5.5, 100]) {
					const result = ClinicProfile.validateUpdate(makeValidInput({ isVatRegistered: false, vatRate: input }))
					expect(result.isOk()).toBe(true)
					if (result.isOk()) {
						expect(result.value.isVatRegistered).toBe(false)
						expect(result.value.vatRate).toBe(7)
					}
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects blank or whitespace-only clinicName", () => {
				for (const clinicName of ["", "   ", "\t\n"]) {
					const result = ClinicProfile.validateUpdate(makeValidInput({ clinicName: clinicName }))
					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
					}
				}
			})

			test("rejects null vatRate when isVatRegistered is true", () => {
				const result = ClinicProfile.validateUpdate(makeValidInput({ isVatRegistered: true, vatRate: null }))
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects out-of-range, non-finite, or >2-decimal vatRate regardless of isVatRegistered", () => {
				for (const isVatRegistered of [true, false]) {
					for (const badRate of [-0.01, 100.01, 7.123, 0.001, 1.005, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
						const result = ClinicProfile.validateUpdate(makeValidInput({ isVatRegistered: isVatRegistered, vatRate: badRate }))
						expect(result.isErr()).toBe(true)
						if (result.isErr()) {
							expect(result.error).toBeInstanceOf(DomainValidationError)
						}
					}
				}
			})

			test("rejects malformed non-blank taxId, phoneNo, and postalCode", () => {
				const cases: Partial<UpdateClinicProfileInput>[] = [
					{ taxId: "123456789012" },
					{ taxId: "12345678901234" },
					{ taxId: "010556001234A" },
					{ phoneNo: "02123456" },
					{ phoneNo: "08123456789" },
					{ phoneNo: "081-234-5678" },
					{ postalCode: "1011" },
					{ postalCode: "101100" },
					{ postalCode: "1011A" },
				]

				for (const override of cases) {
					const result = ClinicProfile.validateUpdate(makeValidInput(override))
					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
					}
				}
			})

			test("rejects string fields exceeding column length after trim", () => {
				const cases: Partial<UpdateClinicProfileInput>[] = [
					{ clinicName: "a".repeat(151) },
					{ licenseNo: "a".repeat(101) },
					{ lineOaId: "a".repeat(101) },
					{ addressLine: "a".repeat(256) },
					{ subdistrict: "a".repeat(101) },
					{ district: "a".repeat(101) },
					{ province: "a".repeat(101) },
				]

				for (const override of cases) {
					const result = ClinicProfile.validateUpdate(makeValidInput(override))
					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
					}
				}
			})
		})
	})

	describe("planUpdate", () => {
		describe("Happy cases", () => {
			test("returns hasChanges=false when all normalized fields match existing snapshot", () => {
				const snapshot = makeSnapshot({
					clinicName: "Siam Vet Clinic",
					licenseNo: "LIC-12345",
					taxId: "0105560012345",
					isVatRegistered: true,
					vatRate: 7,
					phoneNo: "021234567",
					lineOaId: "@siamvet",
					addressLine: "123 Sukhumvit Rd",
					subdistrict: "Khlong Toei Nuea",
					district: "Watthana",
					province: "Bangkok",
					postalCode: "10110",
				})
				const validated = ClinicProfile.validateUpdate(makeValidInput({ vatRate: 7.0 }))
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const plan = ClinicProfile.fromClinicProfileDb(snapshot).planUpdate(validated.value)
				expect(plan.hasChanges).toBe(false)
				expect(plan.changes).toEqual({})
			})

			test("returns hasChanges=false when toggling false with null vatRate against default 7.00 snapshot", () => {
				const validated = ClinicProfile.validateUpdate(
					makeValidInput({
						clinicName: "Vet Clinic",
						licenseNo: null,
						taxId: null,
						isVatRegistered: false,
						vatRate: null,
						phoneNo: null,
						lineOaId: null,
						addressLine: null,
						subdistrict: null,
						district: null,
						province: null,
						postalCode: null,
					})
				)
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const plan = ClinicProfile.fromClinicProfileDb(makeSnapshot()).planUpdate(validated.value)
				expect(plan.hasChanges).toBe(false)
				expect(plan.changes).toEqual({})
			})

			test("returns only modified columns when subset of fields change", () => {
				const validated = ClinicProfile.validateUpdate(
					makeValidInput({
						clinicName: "Vet Clinic",
						licenseNo: "LIC-999",
						taxId: null,
						isVatRegistered: true,
						vatRate: 10.5,
						phoneNo: null,
						lineOaId: null,
						addressLine: null,
						subdistrict: null,
						district: null,
						province: null,
						postalCode: null,
					})
				)
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const plan = ClinicProfile.fromClinicProfileDb(makeSnapshot()).planUpdate(validated.value)
				expect(plan.hasChanges).toBe(true)
				expect(plan.changes).toEqual({
					licenseNo: "LIC-999",
					isVatRegistered: true,
					vatRate: 10.5,
				})
			})
		})
	})
})
