import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { OwnerAddresses } from "./owner-addresses.vo"

describe("OwnerAddresses", () => {
	describe("create", () => {
		describe("Happy cases", () => {
			test("defaults residential.isDefault to true when billing is omitted", () => {
				const result = OwnerAddresses.create({
					residential: {
						addressLine: " 999/999 ซอยทดสอบ 99 ",
						subdistrict: " คลองตันเหนือ ",
						district: " วัฒนา ",
						province: " กรุงเทพมหานคร ",
						postalCode: " 10110 ",
					},
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.residential).toEqual({
						type: "RESIDENTIAL",
						isDefault: true,
						addressLine: "999/999 ซอยทดสอบ 99",
						subdistrict: "คลองตันเหนือ",
						district: "วัฒนา",
						province: "กรุงเทพมหานคร",
						postalCode: "10110",
					})
					expect(result.value.billing).toBeNull()
					expect(result.value.toRecords()).toHaveLength(1)
				}
			})

			test("defaults residential.isDefault to true when billing is null or billing.isDefault is false", () => {
				const nullBilling = OwnerAddresses.create({
					residential: {
						isDefault: false,
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: null,
				})
				const falseBilling = OwnerAddresses.create({
					residential: {
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: {
						isDefault: false,
						addressLine: "2/2",
						subdistrict: "Sub2",
						district: "Dist2",
						province: "Prov2",
						postalCode: "10200",
					},
				})

				expect(nullBilling.isOk()).toBe(true)
				if (nullBilling.isOk()) {
					expect(nullBilling.value.residential.isDefault).toBe(true)
					expect(nullBilling.value.billing).toBeNull()
				}

				expect(falseBilling.isOk()).toBe(true)
				if (falseBilling.isOk()) {
					expect(falseBilling.value.residential.isDefault).toBe(true)
					expect(falseBilling.value.billing?.isDefault).toBe(false)
					expect(falseBilling.value.toRecords()).toHaveLength(2)
				}
			})

			test("marks billing as default and residential as non-default when billing.isDefault is true", () => {
				const result = OwnerAddresses.create({
					residential: {
						isDefault: false,
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: {
						isDefault: true,
						addressLine: " 2/2 Billing ",
						subdistrict: " Sub2 ",
						district: " Dist2 ",
						province: " Prov2 ",
						postalCode: " 10200 ",
					},
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.residential.isDefault).toBe(false)
					expect(result.value.billing).toEqual({
						type: "BILLING",
						isDefault: true,
						addressLine: "2/2 Billing",
						subdistrict: "Sub2",
						district: "Dist2",
						province: "Prov2",
						postalCode: "10200",
					})
					expect(result.value.toRecords()).toHaveLength(2)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects when both residential and billing are marked isDefault true", () => {
				const result = OwnerAddresses.create({
					residential: {
						isDefault: true,
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: {
						isDefault: true,
						addressLine: "2/2",
						subdistrict: "Sub2",
						district: "Dist2",
						province: "Prov2",
						postalCode: "10200",
					},
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Only one address may be marked as default.")
				}
			})

			test("rejects whitespace-only required fields in residential or billing", () => {
				const blankResidential = OwnerAddresses.create({
					residential: {
						addressLine: "   ",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
				})
				const blankBilling = OwnerAddresses.create({
					residential: {
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: {
						addressLine: "2/2",
						subdistrict: "Sub2",
						district: "Dist2",
						province: "Prov2",
						postalCode: "   ",
					},
				})

				expect(blankResidential.isErr()).toBe(true)
				if (blankResidential.isErr()) {
					expect(blankResidential.error).toBeInstanceOf(DomainValidationError)
				}

				expect(blankBilling.isErr()).toBe(true)
				if (blankBilling.isErr()) {
					expect(blankBilling.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects fields exceeding column length limits", () => {
				const tooLongPostal = OwnerAddresses.create({
					residential: {
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "12345678901",
					},
				})

				expect(tooLongPostal.isErr()).toBe(true)
				if (tooLongPostal.isErr()) {
					expect(tooLongPostal.error).toBeInstanceOf(DomainValidationError)
				}
			})
		})
	})

	describe("diffFrom", () => {
		describe("Happy cases", () => {
			test("returns noop plan when residential and billing match existing records", () => {
				const addresses = OwnerAddresses.create({
					residential: {
						isDefault: false,
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: {
						isDefault: true,
						addressLine: "2/2",
						subdistrict: "Sub2",
						district: "Dist2",
						province: "Prov2",
						postalCode: "10200",
					},
				})
				expect(addresses.isOk()).toBe(true)
				if (addresses.isOk()) {
					const plan = addresses.value.diffFrom({
						residential: {
							id: 10,
							type: "RESIDENTIAL",
							isDefault: false,
							addressLine: "1/1",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: {
							id: 11,
							type: "BILLING",
							isDefault: true,
							addressLine: "2/2",
							subdistrict: "Sub2",
							district: "Dist2",
							province: "Prov2",
							postalCode: "10200",
						},
					})

					expect(plan).toEqual({
						hasChanges: false,
						clearActiveDefaultFirst: false,
						residential: { kind: "noop" },
						billing: { kind: "noop" },
					})
				}
			})

			test("updates changed residential in place, inserts new billing, and sets clearActiveDefaultFirst when billing becomes default", () => {
				const addresses = OwnerAddresses.create({
					residential: {
						isDefault: false,
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: {
						isDefault: true,
						addressLine: "2/2",
						subdistrict: "Sub2",
						district: "Dist2",
						province: "Prov2",
						postalCode: "10200",
					},
				})
				expect(addresses.isOk()).toBe(true)
				if (addresses.isOk() && addresses.value.billing !== null) {
					const plan = addresses.value.diffFrom({
						residential: {
							id: 10,
							type: "RESIDENTIAL",
							isDefault: true,
							addressLine: "1/1",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: null,
					})

					expect(plan).toEqual({
						hasChanges: true,
						clearActiveDefaultFirst: true,
						residential: {
							kind: "update",
							id: 10,
							record: addresses.value.residential,
						},
						billing: {
							kind: "insert",
							record: addresses.value.billing,
						},
					})
				}
			})

			test("soft-deletes removed default billing and promotes residential without clearing active default separately", () => {
				const addresses = OwnerAddresses.create({
					residential: {
						isDefault: false,
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
					billing: null,
				})
				expect(addresses.isOk()).toBe(true)
				if (addresses.isOk()) {
					const plan = addresses.value.diffFrom({
						residential: {
							id: 10,
							type: "RESIDENTIAL",
							isDefault: false,
							addressLine: "1/1",
							subdistrict: "Sub",
							district: "Dist",
							province: "Prov",
							postalCode: "10110",
						},
						billing: {
							id: 11,
							type: "BILLING",
							isDefault: true,
							addressLine: "2/2",
							subdistrict: "Sub2",
							district: "Dist2",
							province: "Prov2",
							postalCode: "10200",
						},
					})

					expect(plan).toEqual({
						hasChanges: true,
						clearActiveDefaultFirst: true,
						residential: {
							kind: "update",
							id: 10,
							record: addresses.value.residential,
						},
						billing: {
							kind: "softDelete",
							id: 11,
						},
					})
				}
			})

			test("inserts missing residential row to self-heal incomplete DB state", () => {
				const addresses = OwnerAddresses.create({
					residential: {
						addressLine: "1/1",
						subdistrict: "Sub",
						district: "Dist",
						province: "Prov",
						postalCode: "10110",
					},
				})
				expect(addresses.isOk()).toBe(true)
				if (addresses.isOk()) {
					const plan = addresses.value.diffFrom({
						residential: null,
						billing: null,
					})

					expect(plan).toEqual({
						hasChanges: true,
						clearActiveDefaultFirst: false,
						residential: {
							kind: "insert",
							record: addresses.value.residential,
						},
						billing: { kind: "noop" },
					})
				}
			})
		})
	})
})
