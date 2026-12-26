import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import {
	MAX_SERVICE_PRICE_AMOUNT,
	MAX_SERVICE_PRICE_REASON_LENGTH,
	normalizePriceReason,
	parseRfc3339DateTime,
	validateEffectiveRange,
	validateInitialServicePrice,
	validateUnitPrice,
} from "src/module/clinic-settings/domain/service-price.domain"

describe("service-price domain", () => {
	describe("validateUnitPrice", () => {
		describe("Happy cases", () => {
			test("accepts zero, integers, up to 2 decimal places, and max amount", () => {
				expect(validateUnitPrice(0)._unsafeUnwrap()).toBe(0)
				expect(validateUnitPrice(-0)._unsafeUnwrap()).toBe(0)
				expect(Object.is(validateUnitPrice(-0)._unsafeUnwrap(), 0)).toBe(true)
				expect(validateUnitPrice(500)._unsafeUnwrap()).toBe(500)
				expect(validateUnitPrice(199.5)._unsafeUnwrap()).toBe(199.5)
				expect(validateUnitPrice(199.99)._unsafeUnwrap()).toBe(199.99)
				expect(validateUnitPrice(MAX_SERVICE_PRICE_AMOUNT)._unsafeUnwrap()).toBe(MAX_SERVICE_PRICE_AMOUNT)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects negative, non-finite, above max, and more than 2 decimal places", () => {
				for (const bad of [-0.01, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, MAX_SERVICE_PRICE_AMOUNT + 0.01]) {
					const res = validateUnitPrice(bad)
					expect(res.isErr()).toBe(true)
					expect(res._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
					expect(res._unsafeUnwrapErr().message).toBe("Field 'unit_price' must be between 0 and 999999999999.99.")
				}

				for (const badDecimals of [0.001, 10.123, 1.005]) {
					const res = validateUnitPrice(badDecimals)
					expect(res.isErr()).toBe(true)
					expect(res._unsafeUnwrapErr().message).toBe("Field 'unit_price' must have at most 2 decimal places.")
				}
			})
		})
	})

	describe("normalizePriceReason", () => {
		describe("Happy cases", () => {
			test("coerces null and blank strings to null and trims surrounding spaces", () => {
				expect(normalizePriceReason(null)._unsafeUnwrap()).toBeNull()
				expect(normalizePriceReason("")._unsafeUnwrap()).toBeNull()
				expect(normalizePriceReason("   \t\n  ")._unsafeUnwrap()).toBeNull()
				expect(normalizePriceReason("  Initial tariff  ")._unsafeUnwrap()).toBe("Initial tariff")
				expect(normalizePriceReason("a".repeat(MAX_SERVICE_PRICE_REASON_LENGTH))._unsafeUnwrap()).toHaveLength(MAX_SERVICE_PRICE_REASON_LENGTH)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects strings exceeding 300 characters", () => {
				const res = normalizePriceReason("a".repeat(MAX_SERVICE_PRICE_REASON_LENGTH + 1))
				expect(res.isErr()).toBe(true)
				expect(res._unsafeUnwrapErr().message).toBe("Field 'price_reason' must be at most 300 characters.")
			})
		})
	})

	describe("parseRfc3339DateTime", () => {
		describe("Happy cases", () => {
			test("parses valid RFC 3339 datetimes with Z or numeric offset", () => {
				expect(parseRfc3339DateTime("2026-01-01T00:00:00Z")?.toISOString()).toBe("2026-01-01T00:00:00.000Z")
				expect(parseRfc3339DateTime("2026-01-01T07:00:00+07:00")?.toISOString()).toBe("2026-01-01T00:00:00.000Z")
				expect(parseRfc3339DateTime("2026-12-31T23:59:59.123-05:30")?.toISOString()).toBe("2027-01-01T05:29:59.123Z")
			})
		})

		describe("Unhappy cases", () => {
			test("rejects missing offset, impossible calendar dates, and out-of-range offsets", () => {
				expect(parseRfc3339DateTime("2026-01-01")).toBeNull()
				expect(parseRfc3339DateTime("2026-01-01T00:00:00")).toBeNull()
				expect(parseRfc3339DateTime("2026-02-29T00:00:00Z")).toBeNull()
				expect(parseRfc3339DateTime("2026-01-01T00:00:00+24:00")).toBeNull()
				expect(parseRfc3339DateTime("2026-01-01T00:00:00+07:60")).toBeNull()
			})
		})
	})

	describe("validateEffectiveRange", () => {
		describe("Happy cases", () => {
			test("accepts open-ended range or effective_to strictly after effective_from", () => {
				const open = validateEffectiveRange("2026-01-01T00:00:00Z", null)._unsafeUnwrap()
				expect(open.effectiveFrom.toISOString()).toBe("2026-01-01T00:00:00.000Z")
				expect(open.effectiveTo).toBeNull()

				const bounded = validateEffectiveRange("2026-01-01T07:00:00+07:00", "2026-01-01T00:00:01Z")._unsafeUnwrap()
				expect(bounded.effectiveFrom.toISOString()).toBe("2026-01-01T00:00:00.000Z")
				expect(bounded.effectiveTo?.toISOString()).toBe("2026-01-01T00:00:01.000Z")
			})
		})

		describe("Unhappy cases", () => {
			test("rejects invalid timestamps and effective_to <= effective_from", () => {
				expect(validateEffectiveRange("bad", null)._unsafeUnwrapErr().message).toBe("Field 'effective_from' must be a valid RFC 3339 date-time.")
				expect(validateEffectiveRange("2026-01-01T00:00:00Z", "bad")._unsafeUnwrapErr().message).toBe("Field 'effective_to' must be a valid RFC 3339 date-time.")
				expect(validateEffectiveRange("2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z")._unsafeUnwrapErr().message).toBe(
					"Field 'effective_to' must be after 'effective_from'."
				)
				expect(validateEffectiveRange("2026-01-01T00:00:00Z", "2025-12-31T23:59:59Z")._unsafeUnwrapErr().message).toBe(
					"Field 'effective_to' must be after 'effective_from'."
				)
			})
		})
	})

	describe("validateInitialServicePrice", () => {
		describe("Happy cases", () => {
			test("normalizes valid DRAFT and ACTIVE initial prices", () => {
				const draft = validateInitialServicePrice({
					unitPrice: 0,
					effectiveFrom: "2026-01-01T07:00:00+07:00",
					effectiveTo: null,
					status: "DRAFT",
					priceReason: "   ",
				})._unsafeUnwrap()

				expect(draft.unitPrice).toBe(0)
				expect(draft.priceReason).toBeNull()
				expect(draft.effectiveFrom.toISOString()).toBe("2026-01-01T00:00:00.000Z")
				expect(draft.effectiveTo).toBeNull()
				expect(draft.status).toBe("DRAFT")

				const active = validateInitialServicePrice({
					unitPrice: 350.25,
					effectiveFrom: "2026-01-01T00:00:00Z",
					effectiveTo: "2027-01-01T00:00:00Z",
					status: "ACTIVE",
					priceReason: "  Standard rate  ",
				})._unsafeUnwrap()

				expect(active.unitPrice).toBe(350.25)
				expect(active.priceReason).toBe("Standard rate")
				expect(active.status).toBe("ACTIVE")
			})
		})

		describe("Unhappy cases", () => {
			test("rejects statuses other than DRAFT or ACTIVE", () => {
				const res = validateInitialServicePrice({
					unitPrice: 100,
					effectiveFrom: "2026-01-01T00:00:00Z",
					effectiveTo: null,
					status: "ENDED" as "DRAFT",
				})
				expect(res.isErr()).toBe(true)
				expect(res._unsafeUnwrapErr().message).toBe("Field 'status' must be one of DRAFT, ACTIVE.")
			})
		})
	})
})
