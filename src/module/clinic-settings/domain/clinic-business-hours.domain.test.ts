import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import {
	type ClinicBusinessHourDbSnapshot,
	type UpdateClinicBusinessHourItemInput,
	planClinicBusinessHoursUpdate,
	validateClinicBusinessHoursUpdate,
} from "./clinic-business-hours.domain"

function makeSnapshot(overrides: Partial<ClinicBusinessHourDbSnapshot> & { readonly id: number; readonly dayOfWeek: number }): ClinicBusinessHourDbSnapshot {
	return {
		openTime: "09:00",
		closeTime: "18:00",
		isOpen: true,
		...overrides,
	}
}

function makeItem(overrides: Partial<UpdateClinicBusinessHourItemInput> & { readonly id: number }): UpdateClinicBusinessHourItemInput {
	return {
		openTime: "09:00",
		closeTime: "18:00",
		isOpen: true,
		...overrides,
	}
}

describe("ClinicBusinessHours domain", () => {
	describe("validateClinicBusinessHoursUpdate", () => {
		describe("Happy cases", () => {
			test("accepts 1-item update with any valid minute in 00:00..23:59", () => {
				const result = validateClinicBusinessHoursUpdate([makeItem({ id: 3, openTime: "08:07", closeTime: "23:59", isOpen: true })])

				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}
				expect(result.value).toEqual([{ id: 3, openTime: "08:07", closeTime: "23:59", isOpen: true }])
			})

			test("accepts 7-item update with all weekdays closed when times stay valid", () => {
				const items = [1, 2, 3, 4, 5, 6, 7].map((id) => makeItem({ id: id, openTime: "09:00", closeTime: "18:00", isOpen: false }))

				const result = validateClinicBusinessHoursUpdate(items)

				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}
				expect(result.value).toHaveLength(7)
				expect(result.value.every((item) => item.isOpen === false)).toBe(true)
			})

			test("accepts earliest valid minute range 00:00 to 00:01", () => {
				const result = validateClinicBusinessHoursUpdate([makeItem({ id: 1, openTime: "00:00", closeTime: "00:01", isOpen: true })])

				expect(result.isOk()).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects empty array", () => {
				const result = validateClinicBusinessHoursUpdate([])

				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(DomainValidationError)
			})

			test("rejects more than 7 items", () => {
				const items = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => makeItem({ id: id }))
				const result = validateClinicBusinessHoursUpdate(items)

				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(DomainValidationError)
			})

			test("rejects duplicate id values in the same request", () => {
				const result = validateClinicBusinessHoursUpdate([
					makeItem({ id: 2, openTime: "09:00", closeTime: "17:00" }),
					makeItem({ id: 2, openTime: "10:00", closeTime: "18:00" }),
				])

				expect(result.isErr()).toBe(true)
				if (result.isOk()) {
					return
				}
				expect(result.error).toBeInstanceOf(DomainValidationError)
				expect(result.error.message).toContain("2")
			})

			test("rejects non-positive or non-safe-integer id", () => {
				for (const badId of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
					const result = validateClinicBusinessHoursUpdate([makeItem({ id: badId })])

					expect(result.isErr()).toBe(true)
					if (result.isOk()) {
						return
					}
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})

			test("rejects malformed HH:mm times including 24:00, seconds, and blank strings", () => {
				const badTimes = ["", "   ", "9:00", "24:00", "12:60", "09:00:00", "25:10", "ab:cd"]
				for (const badTime of badTimes) {
					const openResult = validateClinicBusinessHoursUpdate([makeItem({ id: 1, openTime: badTime, closeTime: "18:00" })])
					expect(openResult.isErr()).toBe(true)

					const closeResult = validateClinicBusinessHoursUpdate([makeItem({ id: 1, openTime: "09:00", closeTime: badTime })])
					expect(closeResult.isErr()).toBe(true)
				}
			})

			test("rejects close_time equal to or before open_time even when is_open is false", () => {
				const cases = [
					{ openTime: "09:00", closeTime: "09:00", isOpen: true },
					{ openTime: "18:00", closeTime: "09:00", isOpen: true },
					{ openTime: "09:00", closeTime: "09:00", isOpen: false },
					{ openTime: "18:00", closeTime: "09:00", isOpen: false },
				]

				for (const c of cases) {
					const result = validateClinicBusinessHoursUpdate([makeItem({ id: 1, ...c })])

					expect(result.isErr()).toBe(true)
					if (result.isOk()) {
						return
					}
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toContain("close_time")
				}
			})
		})
	})

	describe("planClinicBusinessHoursUpdate", () => {
		describe("Happy cases", () => {
			test("returns empty plan on total no-op when all fields match snapshots", () => {
				const existing = [
					makeSnapshot({ id: 1, dayOfWeek: 1, openTime: "09:00", closeTime: "18:00", isOpen: true }),
					makeSnapshot({ id: 2, dayOfWeek: 2, openTime: "10:00", closeTime: "17:30", isOpen: false }),
				]
				const next = [makeItem({ id: 1, openTime: "09:00", closeTime: "18:00", isOpen: true }), makeItem({ id: 2, openTime: "10:00", closeTime: "17:30", isOpen: false })]

				const plan = planClinicBusinessHoursUpdate(existing, next)

				expect(plan).toEqual([])
			})

			test("returns only changed rows and only changed columns per row", () => {
				const existing = [
					makeSnapshot({ id: 1, dayOfWeek: 1, openTime: "09:00", closeTime: "18:00", isOpen: true }),
					makeSnapshot({ id: 2, dayOfWeek: 2, openTime: "09:00", closeTime: "18:00", isOpen: true }),
					makeSnapshot({ id: 3, dayOfWeek: 3, openTime: "09:00", closeTime: "18:00", isOpen: true }),
				]
				const next = [
					makeItem({ id: 1, openTime: "09:00", closeTime: "18:00", isOpen: true }),
					makeItem({ id: 2, openTime: "08:30", closeTime: "18:00", isOpen: true }),
					makeItem({ id: 3, openTime: "09:00", closeTime: "19:15", isOpen: false }),
				]

				const plan = planClinicBusinessHoursUpdate(existing, next)

				expect(plan).toEqual([
					{ id: 2, changes: { openTime: "08:30" } },
					{ id: 3, changes: { closeTime: "19:15", isOpen: false } },
				])
			})
		})
	})
})
