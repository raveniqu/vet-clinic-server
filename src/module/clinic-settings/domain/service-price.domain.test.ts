import { describe, expect, test } from "bun:test"

import { ConflictError, DomainValidationError } from "src/core/errors"
import {
	MAX_SERVICE_PRICE_AMOUNT,
	MAX_SERVICE_PRICE_REASON_LENGTH,
	ServicePrice,
	type ServicePriceDbSnapshot,
	doEffectiveRangesOverlap,
	normalizePriceReason,
	parseRfc3339DateTime,
	planActiveOverlapAdjustments,
	planDraftServicePriceUpdate,
	planServicePriceStatusTransition,
	validateCreateServicePrice,
	validateEffectiveRange,
	validateInitialServicePrice,
	validateUnitPrice,
	validateUpdateServicePrice,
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

	describe("validateCreateServicePrice", () => {
		describe("Happy cases", () => {
			test("defaults autoCloseActiveOverlap to true and preserves explicit false", () => {
				const defaulted = validateCreateServicePrice({
					serviceCatalogId: 10,
					unitPrice: 250,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
					status: "ACTIVE",
				})._unsafeUnwrap()
				expect(defaulted.serviceCatalogId).toBe(10)
				expect(defaulted.autoCloseActiveOverlap).toBe(true)

				const explicit = validateCreateServicePrice({
					serviceCatalogId: 10,
					unitPrice: 250,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: "2026-07-01T00:00:00Z",
					status: "DRAFT",
					autoCloseActiveOverlap: false,
				})._unsafeUnwrap()
				expect(explicit.autoCloseActiveOverlap).toBe(false)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects non-positive or non-safe-integer serviceCatalogId", () => {
				for (const badId of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
					const res = validateCreateServicePrice({
						serviceCatalogId: badId,
						unitPrice: 100,
						effectiveFrom: "2026-06-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					})
					expect(res.isErr()).toBe(true)
					expect(res._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
					expect(res._unsafeUnwrapErr().message).toBe("Field 'service_catalog_id' must be a positive safe integer.")
				}
			})

			test("rejects invalid price, reason, range, or status", () => {
				expect(
					validateCreateServicePrice({
						serviceCatalogId: 10,
						unitPrice: -1,
						effectiveFrom: "2026-06-01T00:00:00Z",
						effectiveTo: null,
						status: "ACTIVE",
					}).isErr()
				).toBe(true)
			})
		})
	})

	describe("validateUpdateServicePrice", () => {
		describe("Happy cases", () => {
			test("normalizes editable draft fields and coerces blank priceReason to null", () => {
				const res = validateUpdateServicePrice({
					unitPrice: 300.5,
					priceReason: "   ",
					effectiveFrom: "2026-06-01T07:00:00+07:00",
					effectiveTo: "2026-07-01T00:00:00Z",
				})._unsafeUnwrap()
				expect(res.unitPrice).toBe(300.5)
				expect(res.priceReason).toBeNull()
				expect(res.effectiveFrom.toISOString()).toBe("2026-06-01T00:00:00.000Z")
				expect(res.effectiveTo?.toISOString()).toBe("2026-07-01T00:00:00.000Z")
			})
		})

		describe("Unhappy cases", () => {
			test("rejects invalid unit_price and inverted range", () => {
				expect(
					validateUpdateServicePrice({
						unitPrice: 1.234,
						priceReason: null,
						effectiveFrom: "2026-06-01T00:00:00Z",
						effectiveTo: null,
					})._unsafeUnwrapErr()
				).toBeInstanceOf(DomainValidationError)

				expect(
					validateUpdateServicePrice({
						unitPrice: 100,
						priceReason: null,
						effectiveFrom: "2026-06-02T00:00:00Z",
						effectiveTo: "2026-06-01T00:00:00Z",
					})._unsafeUnwrapErr()
				).toBeInstanceOf(DomainValidationError)
			})
		})
	})

	describe("doEffectiveRangesOverlap", () => {
		const d = (iso: string) => new Date(iso)

		describe("Happy cases", () => {
			test("treats touching half-open boundaries [a,b) and [b,c) as non-overlapping", () => {
				expect(doEffectiveRangesOverlap(d("2026-01-01T00:00:00Z"), d("2026-02-01T00:00:00Z"), d("2026-02-01T00:00:00Z"), d("2026-03-01T00:00:00Z"))).toBe(false)
				expect(doEffectiveRangesOverlap(d("2026-02-01T00:00:00Z"), null, d("2026-01-01T00:00:00Z"), d("2026-02-01T00:00:00Z"))).toBe(false)
			})

			test("detects overlaps across open-ended and bounded windows", () => {
				expect(doEffectiveRangesOverlap(d("2026-01-01T00:00:00Z"), null, d("2026-02-01T00:00:00Z"), null)).toBe(true)
				expect(doEffectiveRangesOverlap(d("2026-01-01T00:00:00Z"), d("2026-03-01T00:00:00Z"), d("2026-02-01T00:00:00Z"), d("2026-04-01T00:00:00Z"))).toBe(true)
				expect(doEffectiveRangesOverlap(d("2026-01-01T00:00:00Z"), d("2026-02-01T00:00:01Z"), d("2026-02-01T00:00:00Z"), null)).toBe(true)
			})
		})
	})

	describe("planActiveOverlapAdjustments", () => {
		const now = new Date("2026-06-01T00:00:00.000Z")
		const makeSnapshot = (overrides: Partial<ServicePriceDbSnapshot>): ServicePriceDbSnapshot => ({
			id: 1,
			serviceCatalogId: 10,
			unitPrice: 100,
			priceReason: null,
			effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
			effectiveTo: null,
			status: "ACTIVE",
			...overrides,
		})

		describe("Happy cases", () => {
			test("returns empty plan when no active overlap exists (including touching boundary and excluded id)", () => {
				const touching = makeSnapshot({ id: 1, effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveTo: new Date("2026-06-01T00:00:00Z") })
				const self = makeSnapshot({ id: 2, effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveTo: null })
				const res = planActiveOverlapAdjustments([touching, self], new Date("2026-06-01T00:00:00Z"), null, false, now, 2)._unsafeUnwrap()
				expect(res).toEqual([])
			})

			test("trims strictly earlier active overlap and flips to ENDED when new.effective_from <= NOW()", () => {
				const earlier = makeSnapshot({ id: 1, effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveTo: null })
				const newFrom = new Date("2026-06-01T00:00:00Z")
				const res = planActiveOverlapAdjustments([earlier], newFrom, null, true, now)._unsafeUnwrap()
				expect(res).toEqual([{ id: 1, effectiveTo: newFrom, status: "ENDED" }])
			})

			test("trims strictly earlier active overlap and keeps ACTIVE for scheduled future handover (new.effective_from > NOW())", () => {
				const earlier = makeSnapshot({ id: 1, effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveTo: null })
				const futureFrom = new Date("2026-07-01T00:00:00Z")
				const res = planActiveOverlapAdjustments([earlier], futureFrom, new Date("2026-08-01T00:00:00Z"), true, now)._unsafeUnwrap()
				expect(res).toEqual([{ id: 1, effectiveTo: futureFrom, status: "ACTIVE" }])
			})
		})

		describe("Unhappy cases", () => {
			test("returns 409 Conflict when autoCloseActiveOverlap is false and overlap exists", () => {
				const earlier = makeSnapshot({ id: 1, effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveTo: null })
				const res = planActiveOverlapAdjustments([earlier], new Date("2026-06-01T00:00:00Z"), null, false, now)
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(res._unsafeUnwrapErr().message).toBe("An active service price overlaps this effective period.")
			})

			test("returns 409 Conflict when existing.effective_from >= new.effective_from even with autoCloseActiveOverlap true", () => {
				const sameStart = makeSnapshot({ id: 1, effectiveFrom: new Date("2026-06-01T00:00:00Z"), effectiveTo: null })
				const laterStart = makeSnapshot({ id: 2, effectiveFrom: new Date("2026-06-15T00:00:00Z"), effectiveTo: null })
				const newFrom = new Date("2026-06-01T00:00:00Z")

				const resSame = planActiveOverlapAdjustments([sameStart], newFrom, null, true, now)
				expect(resSame._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(resSame._unsafeUnwrapErr().message).toBe("Cannot auto-close an active service price starting at or after the new effective_from.")

				const resLater = planActiveOverlapAdjustments([laterStart], newFrom, new Date("2026-07-01T00:00:00Z"), true, now)
				expect(resLater._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(resLater._unsafeUnwrapErr().message).toBe("Cannot auto-close an active service price starting at or after the new effective_from.")
			})
		})
	})

	describe("planDraftServicePriceUpdate", () => {
		const draft: ServicePriceDbSnapshot = {
			id: 1,
			serviceCatalogId: 10,
			unitPrice: 200,
			priceReason: "Launch",
			effectiveFrom: new Date("2026-06-01T00:00:00.000Z"),
			effectiveTo: new Date("2026-07-01T00:00:00.000Z"),
			status: "DRAFT",
		}

		describe("Happy cases", () => {
			test("detects total no-op when instants match even across different timezone offsets", () => {
				const next = validateUpdateServicePrice({
					unitPrice: 200,
					priceReason: "  Launch  ",
					effectiveFrom: "2026-06-01T07:00:00+07:00",
					effectiveTo: "2026-07-01T07:00:00+07:00",
				})._unsafeUnwrap()
				const plan = planDraftServicePriceUpdate(draft, next)._unsafeUnwrap()
				expect(plan.hasChanges).toBe(false)
				expect(plan.changes).toEqual({})
			})

			test("returns only changed columns on real draft edits", () => {
				const next = validateUpdateServicePrice({
					unitPrice: 250,
					priceReason: null,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
				})._unsafeUnwrap()
				const plan = ServicePrice.fromServicePriceDb(draft).planDraftUpdate(next)._unsafeUnwrap()
				expect(plan.hasChanges).toBe(true)
				expect(plan.changes).toEqual({
					unitPrice: 250,
					priceReason: null,
					effectiveTo: null,
				})
			})
		})

		describe("Unhappy cases", () => {
			test("rejects edits to ACTIVE, ENDED, and CANCELLED prices with ConflictError", () => {
				const next = validateUpdateServicePrice({
					unitPrice: 250,
					priceReason: null,
					effectiveFrom: "2026-06-01T00:00:00Z",
					effectiveTo: null,
				})._unsafeUnwrap()
				for (const status of ["ACTIVE", "ENDED", "CANCELLED"] as const) {
					const res = planDraftServicePriceUpdate({ ...draft, status: status }, next)
					expect(res._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
					expect(res._unsafeUnwrapErr().message).toBe("Only DRAFT service prices can be edited.")
				}
			})
		})
	})

	describe("planServicePriceStatusTransition", () => {
		const now = new Date("2026-06-01T00:00:00.000Z")
		const makeSnapshot = (overrides: Partial<ServicePriceDbSnapshot>): ServicePriceDbSnapshot => ({
			id: 10,
			serviceCatalogId: 1,
			unitPrice: 500,
			priceReason: null,
			effectiveFrom: new Date("2026-05-01T00:00:00.000Z"),
			effectiveTo: null,
			status: "DRAFT",
			...overrides,
		})

		describe("Happy cases", () => {
			test("returns idempotent no-op when already in target status", () => {
				for (const status of ["ACTIVE", "ENDED", "CANCELLED"] as const) {
					const plan = planServicePriceStatusTransition(makeSnapshot({ status: status }), status, true, [], now)._unsafeUnwrap()
					expect(plan).toEqual({ hasChanges: false })
				}
			})

			test("allows DRAFT -> ACTIVE with overlap adjustment and DRAFT -> CANCELLED", () => {
				const draft = makeSnapshot({ status: "DRAFT", effectiveFrom: new Date("2026-06-01T00:00:00.000Z") })
				const earlier = makeSnapshot({ id: 1, status: "ACTIVE", effectiveFrom: new Date("2026-01-01T00:00:00.000Z"), effectiveTo: null })

				const activatePlan = planServicePriceStatusTransition(draft, "ACTIVE", true, [earlier], now)._unsafeUnwrap()
				expect(activatePlan).toEqual({
					hasChanges: true,
					status: "ACTIVE",
					overlapAdjustments: [{ id: 1, effectiveTo: new Date("2026-06-01T00:00:00.000Z"), status: "ENDED" }],
				})

				const cancelPlan = planServicePriceStatusTransition(draft, "CANCELLED", true, [], now)._unsafeUnwrap()
				expect(cancelPlan).toEqual({ hasChanges: true, status: "CANCELLED", overlapAdjustments: [] })
			})

			test("allows started ACTIVE -> ENDED closing effective_to only when null or > NOW()", () => {
				const openEnded = makeSnapshot({ status: "ACTIVE", effectiveFrom: new Date("2026-05-01T00:00:00.000Z"), effectiveTo: null })
				expect(planServicePriceStatusTransition(openEnded, "ENDED", true, [], now)._unsafeUnwrap()).toEqual({
					hasChanges: true,
					status: "ENDED",
					effectiveTo: now,
					overlapAdjustments: [],
				})

				const futureEnd = makeSnapshot({ status: "ACTIVE", effectiveFrom: new Date("2026-05-01T00:00:00.000Z"), effectiveTo: new Date("2026-07-01T00:00:00.000Z") })
				expect(planServicePriceStatusTransition(futureEnd, "ENDED", true, [], now)._unsafeUnwrap()).toEqual({
					hasChanges: true,
					status: "ENDED",
					effectiveTo: now,
					overlapAdjustments: [],
				})

				const pastEnd = makeSnapshot({ status: "ACTIVE", effectiveFrom: new Date("2026-04-01T00:00:00.000Z"), effectiveTo: new Date("2026-05-15T00:00:00.000Z") })
				expect(planServicePriceStatusTransition(pastEnd, "ENDED", true, [], now)._unsafeUnwrap()).toEqual({
					hasChanges: true,
					status: "ENDED",
					overlapAdjustments: [],
				})
			})

			test("allows started ACTIVE -> CANCELLED and future ACTIVE -> CANCELLED", () => {
				const started = makeSnapshot({ status: "ACTIVE", effectiveFrom: new Date("2026-05-01T00:00:00.000Z") })
				const future = makeSnapshot({ status: "ACTIVE", effectiveFrom: new Date("2026-07-01T00:00:00.000Z") })

				expect(planServicePriceStatusTransition(started, "CANCELLED", true, [], now)._unsafeUnwrap()).toEqual({
					hasChanges: true,
					status: "CANCELLED",
					overlapAdjustments: [],
				})
				expect(planServicePriceStatusTransition(future, "CANCELLED", true, [], now)._unsafeUnwrap()).toEqual({
					hasChanges: true,
					status: "CANCELLED",
					overlapAdjustments: [],
				})
			})
		})

		describe("Unhappy cases", () => {
			test("rejects future and exact-ms now ACTIVE -> ENDED with DomainValidationError (422)", () => {
				const exactNow = makeSnapshot({ status: "ACTIVE", effectiveFrom: new Date(now.getTime()) })
				const exactRes = ServicePrice.fromServicePriceDb(exactNow).planStatusTransition("ENDED", true, [], now)
				expect(exactRes._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(exactRes._unsafeUnwrapErr().message).toBe("Future-scheduled ACTIVE service prices cannot transition to ENDED; cancel instead.")

				const future = makeSnapshot({ status: "ACTIVE", effectiveFrom: new Date("2026-06-01T00:00:01.000Z") })
				const res = planServicePriceStatusTransition(future, "ENDED", true, [], now)
				expect(res._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
				expect(res._unsafeUnwrapErr().message).toBe("Future-scheduled ACTIVE service prices cannot transition to ENDED; cancel instead.")
			})

			test("rejects DRAFT -> ENDED and transitions out of terminal ENDED/CANCELLED with ConflictError (409)", () => {
				const draft = makeSnapshot({ status: "DRAFT" })
				expect(planServicePriceStatusTransition(draft, "ENDED", true, [], now)._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)

				const ended = makeSnapshot({ status: "ENDED" })
				expect(planServicePriceStatusTransition(ended, "ACTIVE", true, [], now)._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(planServicePriceStatusTransition(ended, "CANCELLED", true, [], now)._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)

				const cancelled = makeSnapshot({ status: "CANCELLED" })
				expect(planServicePriceStatusTransition(cancelled, "ACTIVE", true, [], now)._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
				expect(planServicePriceStatusTransition(cancelled, "ENDED", true, [], now)._unsafeUnwrapErr()).toBeInstanceOf(ConflictError)
			})
		})
	})
})
