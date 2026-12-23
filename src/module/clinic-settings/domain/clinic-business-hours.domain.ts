import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export const HH_MM_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
export const MAX_WEEKDAYS = 7

export type UpdateClinicBusinessHourItemInput = {
	readonly id: number
	readonly openTime: string
	readonly closeTime: string
	readonly isOpen: boolean
}

export type NormalizedClinicBusinessHourItem = {
	readonly id: number
	readonly openTime: string
	readonly closeTime: string
	readonly isOpen: boolean
}

export type ClinicBusinessHourDbSnapshot = {
	readonly id: number
	readonly dayOfWeek: number
	readonly openTime: string
	readonly closeTime: string
	readonly isOpen: boolean
}

export type ClinicBusinessHourColumnChanges = {
	openTime?: string
	closeTime?: string
	isOpen?: boolean
}

export type ClinicBusinessHourUpdateItem = {
	readonly id: number
	readonly changes: ClinicBusinessHourColumnChanges
}

export function validateClinicBusinessHoursUpdate(items: readonly UpdateClinicBusinessHourItemInput[]): Result<readonly NormalizedClinicBusinessHourItem[], DomainValidationError> {
	if (items.length === 0 || items.length > MAX_WEEKDAYS) {
		return err(new DomainValidationError(`Field 'business_hours' must contain between 1 and ${MAX_WEEKDAYS} items.`))
	}

	const seenIds = new Set<number>()
	const normalized: NormalizedClinicBusinessHourItem[] = []

	for (const item of items) {
		if (!Number.isSafeInteger(item.id) || item.id < 1) {
			return err(new DomainValidationError("Field 'id' must be a positive safe integer."))
		}
		if (seenIds.has(item.id)) {
			return err(new DomainValidationError(`Duplicate business hour id in request: ${item.id}.`))
		}
		seenIds.add(item.id)

		if (!HH_MM_PATTERN.test(item.openTime)) {
			return err(new DomainValidationError(`Field 'open_time' for id ${item.id} must match HH:mm (00:00-23:59).`))
		}
		if (!HH_MM_PATTERN.test(item.closeTime)) {
			return err(new DomainValidationError(`Field 'close_time' for id ${item.id} must match HH:mm (00:00-23:59).`))
		}
		if (item.closeTime <= item.openTime) {
			return err(new DomainValidationError(`Field 'close_time' must be greater than 'open_time' for id ${item.id}.`))
		}

		normalized.push({
			id: item.id,
			openTime: item.openTime,
			closeTime: item.closeTime,
			isOpen: item.isOpen,
		})
	}

	return ok(normalized)
}

export function planClinicBusinessHoursUpdate(
	existingRows: readonly ClinicBusinessHourDbSnapshot[],
	nextItems: readonly NormalizedClinicBusinessHourItem[]
): readonly ClinicBusinessHourUpdateItem[] {
	const existingById = new Map<number, ClinicBusinessHourDbSnapshot>()
	for (const row of existingRows) {
		existingById.set(row.id, row)
	}

	const updates: ClinicBusinessHourUpdateItem[] = []
	for (const next of nextItems) {
		const current = existingById.get(next.id)
		if (current === undefined) {
			continue
		}

		const changes: ClinicBusinessHourColumnChanges = {}
		if (next.openTime !== current.openTime) {
			changes.openTime = next.openTime
		}
		if (next.closeTime !== current.closeTime) {
			changes.closeTime = next.closeTime
		}
		if (next.isOpen !== current.isOpen) {
			changes.isOpen = next.isOpen
		}

		if (Object.keys(changes).length > 0) {
			updates.push({ id: next.id, changes: changes })
		}
	}

	return updates
}
