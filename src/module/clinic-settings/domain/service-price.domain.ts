import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export const SERVICE_PRICE_STATUSES = ["DRAFT", "ACTIVE", "ENDED", "CANCELLED"] as const
export type ServicePriceStatus = (typeof SERVICE_PRICE_STATUSES)[number]

export const INITIAL_SERVICE_PRICE_STATUSES = ["DRAFT", "ACTIVE"] as const
export type InitialServicePriceStatus = (typeof INITIAL_SERVICE_PRICE_STATUSES)[number]

export const MAX_SERVICE_PRICE_AMOUNT = 999999999999.99
export const MAX_SERVICE_PRICE_REASON_LENGTH = 300

const RFC3339_DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/

export type CreateInitialServicePriceInput = {
	readonly unitPrice: number
	readonly effectiveFrom: string
	readonly effectiveTo: string | null
	readonly status: InitialServicePriceStatus
	readonly priceReason?: string | null
}

export type NormalizedNewServicePriceData = {
	readonly unitPrice: number
	readonly priceReason: string | null
	readonly effectiveFrom: Date
	readonly effectiveTo: Date | null
	readonly status: InitialServicePriceStatus
}

export type ServicePriceRecord = {
	readonly id: number
	readonly serviceCatalogId: number
	readonly unitPrice: number
	readonly priceReason: string | null
	readonly effectiveFrom: string
	readonly effectiveTo: string | null
	readonly status: ServicePriceStatus
	readonly createdAt: string
	readonly updatedAt: string
}

export function isServicePriceStatus(value: string): value is ServicePriceStatus {
	return (SERVICE_PRICE_STATUSES as readonly string[]).includes(value)
}

export function isInitialServicePriceStatus(value: string): value is InitialServicePriceStatus {
	return (INITIAL_SERVICE_PRICE_STATUSES as readonly string[]).includes(value)
}

export function parseRfc3339DateTime(raw: string): Date | null {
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

export function validateUnitPrice(value: number): Result<number, DomainValidationError> {
	if (!Number.isFinite(value) || value < 0 || value > MAX_SERVICE_PRICE_AMOUNT) {
		return err(new DomainValidationError("Field 'unit_price' must be between 0 and 999999999999.99."))
	}
	if (Number(value.toFixed(2)) !== value) {
		return err(new DomainValidationError("Field 'unit_price' must have at most 2 decimal places."))
	}
	return ok(value === 0 ? 0 : value)
}

export function normalizePriceReason(raw: string | null): Result<string | null, DomainValidationError> {
	if (raw === null) {
		return ok(null)
	}
	const trimmed = raw.trim()
	if (trimmed.length === 0) {
		return ok(null)
	}
	if (trimmed.length > MAX_SERVICE_PRICE_REASON_LENGTH) {
		return err(new DomainValidationError(`Field 'price_reason' must be at most ${MAX_SERVICE_PRICE_REASON_LENGTH} characters.`))
	}
	return ok(trimmed)
}

export function validateEffectiveRange(rawFrom: string, rawTo: string | null): Result<{ readonly effectiveFrom: Date; readonly effectiveTo: Date | null }, DomainValidationError> {
	const effectiveFrom = parseRfc3339DateTime(rawFrom.trim())
	if (effectiveFrom === null) {
		return err(new DomainValidationError("Field 'effective_from' must be a valid RFC 3339 date-time."))
	}

	let effectiveTo: Date | null = null
	if (rawTo !== null) {
		effectiveTo = parseRfc3339DateTime(rawTo.trim())
		if (effectiveTo === null) {
			return err(new DomainValidationError("Field 'effective_to' must be a valid RFC 3339 date-time."))
		}
		if (effectiveTo.getTime() <= effectiveFrom.getTime()) {
			return err(new DomainValidationError("Field 'effective_to' must be after 'effective_from'."))
		}
	}

	return ok({ effectiveFrom: effectiveFrom, effectiveTo: effectiveTo })
}

export function validateInitialServicePrice(input: CreateInitialServicePriceInput): Result<NormalizedNewServicePriceData, DomainValidationError> {
	const unitPrice = validateUnitPrice(input.unitPrice)
	if (unitPrice.isErr()) {
		return err(unitPrice.error)
	}

	const priceReason = normalizePriceReason(input.priceReason ?? null)
	if (priceReason.isErr()) {
		return err(priceReason.error)
	}

	const range = validateEffectiveRange(input.effectiveFrom, input.effectiveTo)
	if (range.isErr()) {
		return err(range.error)
	}

	if (!isInitialServicePriceStatus(input.status)) {
		return err(new DomainValidationError("Field 'status' must be one of DRAFT, ACTIVE."))
	}

	return ok({
		unitPrice: unitPrice.value,
		priceReason: priceReason.value,
		effectiveFrom: range.value.effectiveFrom,
		effectiveTo: range.value.effectiveTo,
		status: input.status,
	})
}
