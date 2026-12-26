import { type Result, err, ok } from "neverthrow"

import { ConflictError, DomainValidationError } from "src/core/errors"

export const SERVICE_PRICE_STATUSES = ["DRAFT", "ACTIVE", "ENDED", "CANCELLED"] as const
export type ServicePriceStatus = (typeof SERVICE_PRICE_STATUSES)[number]

export const INITIAL_SERVICE_PRICE_STATUSES = ["DRAFT", "ACTIVE"] as const
export type InitialServicePriceStatus = (typeof INITIAL_SERVICE_PRICE_STATUSES)[number]

export const SERVICE_PRICE_TRANSITION_TARGET_STATUSES = ["ACTIVE", "ENDED", "CANCELLED"] as const
export type ServicePriceTransitionTargetStatus = (typeof SERVICE_PRICE_TRANSITION_TARGET_STATUSES)[number]

export const MAX_SERVICE_PRICE_AMOUNT = 999999999999.99
export const MAX_SERVICE_PRICE_REASON_LENGTH = 300
export const DEFAULT_AUTO_CLOSE_ACTIVE_OVERLAP = true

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

export type ServicePriceDbSnapshot = {
	readonly id: number
	readonly serviceCatalogId: number
	readonly unitPrice: number
	readonly priceReason: string | null
	readonly effectiveFrom: Date
	readonly effectiveTo: Date | null
	readonly status: ServicePriceStatus
}

export type CreateServicePriceInput = CreateInitialServicePriceInput & {
	readonly serviceCatalogId: number
	readonly autoCloseActiveOverlap?: boolean
}

export type NormalizedCreateServicePriceData = NormalizedNewServicePriceData & {
	readonly serviceCatalogId: number
	readonly autoCloseActiveOverlap: boolean
}

export type UpdateServicePriceInput = {
	readonly unitPrice: number
	readonly priceReason: string | null
	readonly effectiveFrom: string
	readonly effectiveTo: string | null
}

export type NormalizedUpdateServicePriceData = {
	readonly unitPrice: number
	readonly priceReason: string | null
	readonly effectiveFrom: Date
	readonly effectiveTo: Date | null
}

export type ServicePriceDraftColumnChanges = {
	unitPrice?: number
	priceReason?: string | null
	effectiveFrom?: Date
	effectiveTo?: Date | null
}

export type ServicePriceDraftUpdatePlan = {
	readonly hasChanges: boolean
	readonly changes: ServicePriceDraftColumnChanges
}

export type ServicePriceOverlapAdjustment = {
	readonly id: number
	readonly effectiveTo: Date
	readonly status: "ACTIVE" | "ENDED"
}

export type ServicePriceStatusTransitionPlan =
	| { readonly hasChanges: false }
	| {
			readonly hasChanges: true
			readonly status: ServicePriceTransitionTargetStatus
			readonly effectiveTo?: Date
			readonly overlapAdjustments: readonly ServicePriceOverlapAdjustment[]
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

export class ServicePrice {
	readonly id: number
	readonly serviceCatalogId: number
	readonly unitPrice: number
	readonly priceReason: string | null
	readonly effectiveFrom: Date
	readonly effectiveTo: Date | null
	readonly status: ServicePriceStatus

	private constructor(snapshot: ServicePriceDbSnapshot) {
		this.id = snapshot.id
		this.serviceCatalogId = snapshot.serviceCatalogId
		this.unitPrice = snapshot.unitPrice
		this.priceReason = snapshot.priceReason
		this.effectiveFrom = snapshot.effectiveFrom
		this.effectiveTo = snapshot.effectiveTo
		this.status = snapshot.status
	}

	static fromServicePriceDb(snapshot: ServicePriceDbSnapshot): ServicePrice {
		return new ServicePrice(snapshot)
	}

	planDraftUpdate(next: NormalizedUpdateServicePriceData): Result<ServicePriceDraftUpdatePlan, ConflictError> {
		return planDraftServicePriceUpdate(this, next)
	}

	planStatusTransition(
		targetStatus: ServicePriceTransitionTargetStatus,
		autoCloseActiveOverlap: boolean,
		overlappingActive: readonly ServicePriceDbSnapshot[],
		now: Date
	): Result<ServicePriceStatusTransitionPlan, DomainValidationError | ConflictError> {
		return planServicePriceStatusTransition(this, targetStatus, autoCloseActiveOverlap, overlappingActive, now)
	}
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

export function validateCreateServicePrice(input: CreateServicePriceInput): Result<NormalizedCreateServicePriceData, DomainValidationError> {
	if (!Number.isSafeInteger(input.serviceCatalogId) || input.serviceCatalogId < 1) {
		return err(new DomainValidationError("Field 'service_catalog_id' must be a positive safe integer."))
	}

	const validated = validateInitialServicePrice(input)
	if (validated.isErr()) {
		return err(validated.error)
	}

	return ok({
		...validated.value,
		serviceCatalogId: input.serviceCatalogId,
		autoCloseActiveOverlap: input.autoCloseActiveOverlap ?? DEFAULT_AUTO_CLOSE_ACTIVE_OVERLAP,
	})
}

export function validateUpdateServicePrice(input: UpdateServicePriceInput): Result<NormalizedUpdateServicePriceData, DomainValidationError> {
	const unitPrice = validateUnitPrice(input.unitPrice)
	if (unitPrice.isErr()) {
		return err(unitPrice.error)
	}

	const priceReason = normalizePriceReason(input.priceReason)
	if (priceReason.isErr()) {
		return err(priceReason.error)
	}

	const range = validateEffectiveRange(input.effectiveFrom, input.effectiveTo)
	if (range.isErr()) {
		return err(range.error)
	}

	return ok({
		unitPrice: unitPrice.value,
		priceReason: priceReason.value,
		effectiveFrom: range.value.effectiveFrom,
		effectiveTo: range.value.effectiveTo,
	})
}

export function doEffectiveRangesOverlap(aFrom: Date, aTo: Date | null, bFrom: Date, bTo: Date | null): boolean {
	return (aTo === null || aTo.getTime() > bFrom.getTime()) && (bTo === null || aFrom.getTime() < bTo.getTime())
}

export function planActiveOverlapAdjustments(
	existingActive: readonly ServicePriceDbSnapshot[],
	newFrom: Date,
	newTo: Date | null,
	autoCloseActiveOverlap: boolean,
	now: Date,
	excludeId?: number
): Result<readonly ServicePriceOverlapAdjustment[], ConflictError> {
	const overlapping = existingActive.filter(
		(row) => row.status === "ACTIVE" && row.id !== excludeId && doEffectiveRangesOverlap(row.effectiveFrom, row.effectiveTo, newFrom, newTo)
	)
	if (overlapping.length === 0) {
		return ok([])
	}

	if (!autoCloseActiveOverlap) {
		return err(new ConflictError("An active service price overlaps this effective period.", null))
	}

	const newFromMs = newFrom.getTime()
	if (overlapping.some((row) => row.effectiveFrom.getTime() >= newFromMs)) {
		return err(new ConflictError("Cannot auto-close an active service price starting at or after the new effective_from.", null))
	}

	// Keep scheduled handovers ACTIVE until newFrom arrives; close already-started overlaps to ENDED.
	const trimmedStatus: "ACTIVE" | "ENDED" = newFromMs <= now.getTime() ? "ENDED" : "ACTIVE"
	return ok(
		overlapping.map((row) => ({
			id: row.id,
			effectiveTo: newFrom,
			status: trimmedStatus,
		}))
	)
}

export function planDraftServicePriceUpdate(existing: ServicePriceDbSnapshot, next: NormalizedUpdateServicePriceData): Result<ServicePriceDraftUpdatePlan, ConflictError> {
	if (existing.status !== "DRAFT") {
		return err(new ConflictError("Only DRAFT service prices can be edited.", null))
	}

	const changes: ServicePriceDraftColumnChanges = {}
	if (next.unitPrice !== existing.unitPrice) {
		changes.unitPrice = next.unitPrice
	}
	if (next.priceReason !== existing.priceReason) {
		changes.priceReason = next.priceReason
	}
	if (next.effectiveFrom.getTime() !== existing.effectiveFrom.getTime()) {
		changes.effectiveFrom = next.effectiveFrom
	}
	const existingToMs = existing.effectiveTo === null ? null : existing.effectiveTo.getTime()
	const nextToMs = next.effectiveTo === null ? null : next.effectiveTo.getTime()
	if (nextToMs !== existingToMs) {
		changes.effectiveTo = next.effectiveTo
	}

	return ok({
		hasChanges: Object.keys(changes).length > 0,
		changes: changes,
	})
}

export function planServicePriceStatusTransition(
	existing: ServicePriceDbSnapshot,
	targetStatus: ServicePriceTransitionTargetStatus,
	autoCloseActiveOverlap: boolean,
	overlappingActive: readonly ServicePriceDbSnapshot[],
	now: Date
): Result<ServicePriceStatusTransitionPlan, DomainValidationError | ConflictError> {
	if (existing.status === targetStatus) {
		return ok({ hasChanges: false })
	}

	if (existing.status === "ENDED" || existing.status === "CANCELLED") {
		return err(new ConflictError("Terminal service prices cannot transition to another status.", null))
	}

	if (existing.status === "DRAFT") {
		if (targetStatus === "CANCELLED") {
			return ok({ hasChanges: true, status: "CANCELLED", overlapAdjustments: [] })
		}
		if (targetStatus === "ACTIVE") {
			const adjustments = planActiveOverlapAdjustments(overlappingActive, existing.effectiveFrom, existing.effectiveTo, autoCloseActiveOverlap, now, existing.id)
			if (adjustments.isErr()) {
				return err(adjustments.error)
			}
			return ok({ hasChanges: true, status: "ACTIVE", overlapAdjustments: adjustments.value })
		}
		return err(new ConflictError("DRAFT service prices cannot transition directly to ENDED.", null))
	}

	// existing.status === "ACTIVE"
	if (targetStatus === "CANCELLED") {
		return ok({ hasChanges: true, status: "CANCELLED", overlapAdjustments: [] })
	}
	// Reject exact-ms equality too: Postgres chk_service_prices_effective_range requires effective_to > effective_from.
	if (existing.effectiveFrom.getTime() >= now.getTime()) {
		return err(new DomainValidationError("Future-scheduled ACTIVE service prices cannot transition to ENDED; cancel instead."))
	}

	const shouldCloseEffectiveTo = existing.effectiveTo === null || existing.effectiveTo.getTime() > now.getTime()
	return ok({
		hasChanges: true,
		status: "ENDED",
		...(shouldCloseEffectiveTo ? { effectiveTo: now } : {}),
		overlapAdjustments: [],
	})
}
