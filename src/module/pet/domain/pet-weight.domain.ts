import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

const MAX_WEIGHT_KG = 9999.999
const RFC3339_DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/

export type RecordPetWeightInput = {
	readonly petId: number
	readonly weightKg: number
	readonly measuredAt?: string | null
}

function parseRfc3339DateTime(raw: string): Date | null {
	const match = RFC3339_DATETIME_PATTERN.exec(raw)
	if (match === null) {
		return null
	}

	const year = Number(match[1])
	const month = Number(match[2])
	const day = Number(match[3])
	const hour = Number(match[4])
	const minute = Number(match[5])
	const second = Number(match[6])

	if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
		return null
	}

	const calendarCheck = new Date(Date.UTC(year, month - 1, day))
	if (calendarCheck.getUTCFullYear() !== year || calendarCheck.getUTCMonth() !== month - 1 || calendarCheck.getUTCDate() !== day) {
		return null
	}

	if (match[7] !== undefined) {
		const offsetHour = Number(match[8])
		const offsetMinute = Number(match[9])
		if (offsetHour > 23 || offsetMinute > 59) {
			return null
		}
	}

	const parsed = new Date(raw)
	return Number.isNaN(parsed.getTime()) ? null : parsed
}

export class PetWeight {
	readonly petId: number
	readonly weightKg: number
	readonly measuredAt: Date | null

	private constructor(petId: number, weightKg: number, measuredAt: Date | null) {
		this.petId = petId
		this.weightKg = weightKg
		this.measuredAt = measuredAt
	}

	static recordNew(input: RecordPetWeightInput, now: Date): Result<PetWeight, DomainValidationError> {
		if (!Number.isFinite(input.weightKg) || input.weightKg <= 0 || input.weightKg > MAX_WEIGHT_KG) {
			return err(new DomainValidationError("Field 'new_weight_kg' must be greater than 0 and at most 9999.999."))
		}

		if (Number(input.weightKg.toFixed(3)) !== input.weightKg) {
			return err(new DomainValidationError("Field 'new_weight_kg' must have at most 3 decimal places."))
		}

		let measuredAt: Date | null = null
		if (input.measuredAt !== undefined && input.measuredAt !== null) {
			const trimmed = input.measuredAt.trim()
			if (trimmed.length > 0) {
				const parsed = parseRfc3339DateTime(trimmed)
				if (parsed === null) {
					return err(new DomainValidationError("Field 'measured_at' must be a valid RFC 3339 date-time."))
				}
				if (parsed.getTime() > now.getTime()) {
					return err(new DomainValidationError("Field 'measured_at' cannot be in the future."))
				}
				measuredAt = parsed
			}
		}

		return ok(new PetWeight(input.petId, input.weightKg, measuredAt))
	}
}
