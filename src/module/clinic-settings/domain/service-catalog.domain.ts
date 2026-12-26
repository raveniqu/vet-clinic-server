import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"
import type { ServiceCategoryDbSnapshot } from "./service-category.domain"
import { type CreateInitialServicePriceInput, type NormalizedNewServicePriceData, type ServicePriceRecord, validateInitialServicePrice } from "./service-price.domain"

export const SERVICE_CATALOG_STATUSES = ["DRAFT", "ACTIVE", "SUSPENDED", "DISCONTINUED"] as const
export type ServiceCatalogStatus = (typeof SERVICE_CATALOG_STATUSES)[number]

export const MAX_SERVICE_CATALOG_NAME_LENGTH = 200
export const MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH = 500
export const MIN_SERVICE_DURATION_MINUTES = 1
export const MAX_SERVICE_DURATION_MINUTES = 480
export const MIN_SERVICE_BUFFER_MINUTES = 0
export const MAX_SERVICE_BUFFER_MINUTES = 120
export const MAX_SERVICE_CATALOG_DISPLAY_ORDER = 32767

export const DEFAULT_SERVICE_BUFFER_MINUTES = 0
export const DEFAULT_SERVICE_CATALOG_BOOLEAN_FLAG = false
export const DEFAULT_SERVICE_CATALOG_STATUS: ServiceCatalogStatus = "ACTIVE"
export const DEFAULT_SERVICE_CATALOG_DISPLAY_ORDER = 0

export type CreateServiceCatalogInput = {
	readonly serviceName: string
	readonly serviceCategoryId: number
	readonly description?: string | null
	readonly serviceDurationMinutes: number
	readonly preBufferMinutes?: number
	readonly postBufferMinutes?: number
	readonly requiresAppointment?: boolean
	readonly requiresVeterinarian?: boolean
	readonly isTaxable?: boolean
	readonly status?: ServiceCatalogStatus
	readonly displayOrder?: number
	readonly initialPrice: CreateInitialServicePriceInput
}

export type NormalizedNewServiceCatalogData = {
	readonly serviceName: string
	readonly serviceCategoryId: number
	readonly description: string | null
	readonly serviceDurationMinutes: number
	readonly preBufferMinutes: number
	readonly postBufferMinutes: number
	readonly requiresAppointment: boolean
	readonly requiresVeterinarian: boolean
	readonly isTaxable: boolean
	readonly status: ServiceCatalogStatus
	readonly displayOrder: number
}

export type UpdateServiceCatalogInput = {
	readonly serviceName: string
	readonly serviceCategoryId: number
	readonly description: string | null
	readonly serviceDurationMinutes: number
	readonly preBufferMinutes: number
	readonly postBufferMinutes: number
	readonly requiresAppointment: boolean
	readonly requiresVeterinarian: boolean
	readonly isTaxable: boolean
	readonly status: ServiceCatalogStatus
	readonly displayOrder: number
}

export type NormalizedUpdateServiceCatalogData = UpdateServiceCatalogInput

export type ServiceCatalogDbSnapshot = {
	readonly id: number
	readonly serviceName: string
	readonly serviceCategoryId: number
	readonly description: string | null
	readonly serviceDurationMinutes: number
	readonly preBufferMinutes: number
	readonly postBufferMinutes: number
	readonly requiresAppointment: boolean
	readonly requiresVeterinarian: boolean
	readonly isTaxable: boolean
	readonly status: ServiceCatalogStatus
	readonly displayOrder: number
}

export type ServiceCatalogCreatedRecord = ServiceCatalogDbSnapshot & {
	readonly createdAt: string
	readonly updatedAt: string
}

export type ServiceCatalogRecord = ServiceCatalogCreatedRecord & {
	readonly categoryCode: string | null
}

export type ServiceCatalogWithInitialPriceRecord = ServiceCatalogRecord & {
	readonly initialPrice: ServicePriceRecord
}

export type ServiceCatalogColumnChanges = {
	serviceName?: string
	serviceCategoryId?: number
	description?: string | null
	serviceDurationMinutes?: number
	preBufferMinutes?: number
	postBufferMinutes?: number
	requiresAppointment?: boolean
	requiresVeterinarian?: boolean
	isTaxable?: boolean
	status?: ServiceCatalogStatus
	displayOrder?: number
}

export type ServiceCatalogUpdatePlan = {
	readonly hasChanges: boolean
	readonly changes: ServiceCatalogColumnChanges
}

export function isServiceCatalogStatus(value: string): value is ServiceCatalogStatus {
	return (SERVICE_CATALOG_STATUSES as readonly string[]).includes(value)
}

export class ServiceCatalog {
	readonly id: number
	readonly serviceName: string
	readonly serviceCategoryId: number
	readonly description: string | null
	readonly serviceDurationMinutes: number
	readonly preBufferMinutes: number
	readonly postBufferMinutes: number
	readonly requiresAppointment: boolean
	readonly requiresVeterinarian: boolean
	readonly isTaxable: boolean
	readonly status: ServiceCatalogStatus
	readonly displayOrder: number

	private constructor(snapshot: ServiceCatalogDbSnapshot) {
		this.id = snapshot.id
		this.serviceName = snapshot.serviceName
		this.serviceCategoryId = snapshot.serviceCategoryId
		this.description = snapshot.description
		this.serviceDurationMinutes = snapshot.serviceDurationMinutes
		this.preBufferMinutes = snapshot.preBufferMinutes
		this.postBufferMinutes = snapshot.postBufferMinutes
		this.requiresAppointment = snapshot.requiresAppointment
		this.requiresVeterinarian = snapshot.requiresVeterinarian
		this.isTaxable = snapshot.isTaxable
		this.status = snapshot.status
		this.displayOrder = snapshot.displayOrder
	}

	static fromServiceCatalogDb(snapshot: ServiceCatalogDbSnapshot): ServiceCatalog {
		return new ServiceCatalog(snapshot)
	}

	static validateCreate(
		input: CreateServiceCatalogInput
	): Result<{ readonly catalog: NormalizedNewServiceCatalogData; readonly initialPrice: NormalizedNewServicePriceData }, DomainValidationError> {
		const catalog = validateCatalogFields({
			serviceName: input.serviceName,
			serviceCategoryId: input.serviceCategoryId,
			description: input.description ?? null,
			serviceDurationMinutes: input.serviceDurationMinutes,
			preBufferMinutes: input.preBufferMinutes ?? DEFAULT_SERVICE_BUFFER_MINUTES,
			postBufferMinutes: input.postBufferMinutes ?? DEFAULT_SERVICE_BUFFER_MINUTES,
			requiresAppointment: input.requiresAppointment ?? DEFAULT_SERVICE_CATALOG_BOOLEAN_FLAG,
			requiresVeterinarian: input.requiresVeterinarian ?? DEFAULT_SERVICE_CATALOG_BOOLEAN_FLAG,
			isTaxable: input.isTaxable ?? DEFAULT_SERVICE_CATALOG_BOOLEAN_FLAG,
			status: input.status ?? DEFAULT_SERVICE_CATALOG_STATUS,
			displayOrder: input.displayOrder ?? DEFAULT_SERVICE_CATALOG_DISPLAY_ORDER,
		})
		if (catalog.isErr()) {
			return err(catalog.error)
		}

		const initialPrice = validateInitialServicePrice(input.initialPrice)
		if (initialPrice.isErr()) {
			return err(initialPrice.error)
		}

		return ok({
			catalog: catalog.value,
			initialPrice: initialPrice.value,
		})
	}

	static validateUpdate(input: UpdateServiceCatalogInput): Result<NormalizedUpdateServiceCatalogData, DomainValidationError> {
		return validateCatalogFields(input)
	}

	static validateCategoryForAssignment(category: ServiceCategoryDbSnapshot): Result<void, DomainValidationError> {
		if (!category.isActive) {
			return err(new DomainValidationError("Service category must be active."))
		}
		return ok(undefined)
	}

	planUpdate(next: NormalizedUpdateServiceCatalogData): ServiceCatalogUpdatePlan {
		const changes: ServiceCatalogColumnChanges = {}

		if (next.serviceName !== this.serviceName) {
			changes.serviceName = next.serviceName
		}
		if (next.serviceCategoryId !== this.serviceCategoryId) {
			changes.serviceCategoryId = next.serviceCategoryId
		}
		if (next.description !== this.description) {
			changes.description = next.description
		}
		if (next.serviceDurationMinutes !== this.serviceDurationMinutes) {
			changes.serviceDurationMinutes = next.serviceDurationMinutes
		}
		if (next.preBufferMinutes !== this.preBufferMinutes) {
			changes.preBufferMinutes = next.preBufferMinutes
		}
		if (next.postBufferMinutes !== this.postBufferMinutes) {
			changes.postBufferMinutes = next.postBufferMinutes
		}
		if (next.requiresAppointment !== this.requiresAppointment) {
			changes.requiresAppointment = next.requiresAppointment
		}
		if (next.requiresVeterinarian !== this.requiresVeterinarian) {
			changes.requiresVeterinarian = next.requiresVeterinarian
		}
		if (next.isTaxable !== this.isTaxable) {
			changes.isTaxable = next.isTaxable
		}
		if (next.status !== this.status) {
			changes.status = next.status
		}
		if (next.displayOrder !== this.displayOrder) {
			changes.displayOrder = next.displayOrder
		}

		return {
			hasChanges: Object.keys(changes).length > 0,
			changes: changes,
		}
	}
}

function validateCatalogFields(input: UpdateServiceCatalogInput): Result<NormalizedNewServiceCatalogData, DomainValidationError> {
	const serviceName = normalizeServiceName(input.serviceName)
	if (serviceName.isErr()) {
		return err(serviceName.error)
	}

	const serviceCategoryId = validatePositiveSafeInt(input.serviceCategoryId, "service_category_id")
	if (serviceCategoryId.isErr()) {
		return err(serviceCategoryId.error)
	}

	const description = normalizeDescription(input.description)
	if (description.isErr()) {
		return err(description.error)
	}

	const serviceDurationMinutes = validateIntRange(input.serviceDurationMinutes, "service_duration_minutes", MIN_SERVICE_DURATION_MINUTES, MAX_SERVICE_DURATION_MINUTES)
	if (serviceDurationMinutes.isErr()) {
		return err(serviceDurationMinutes.error)
	}

	const preBufferMinutes = validateIntRange(input.preBufferMinutes, "pre_buffer_minutes", MIN_SERVICE_BUFFER_MINUTES, MAX_SERVICE_BUFFER_MINUTES)
	if (preBufferMinutes.isErr()) {
		return err(preBufferMinutes.error)
	}

	const postBufferMinutes = validateIntRange(input.postBufferMinutes, "post_buffer_minutes", MIN_SERVICE_BUFFER_MINUTES, MAX_SERVICE_BUFFER_MINUTES)
	if (postBufferMinutes.isErr()) {
		return err(postBufferMinutes.error)
	}

	if (!isServiceCatalogStatus(input.status)) {
		return err(new DomainValidationError("Field 'status' must be one of DRAFT, ACTIVE, SUSPENDED, DISCONTINUED."))
	}

	const displayOrder = validateIntRange(input.displayOrder, "display_order", 0, MAX_SERVICE_CATALOG_DISPLAY_ORDER)
	if (displayOrder.isErr()) {
		return err(displayOrder.error)
	}

	return ok({
		serviceName: serviceName.value,
		serviceCategoryId: serviceCategoryId.value,
		description: description.value,
		serviceDurationMinutes: serviceDurationMinutes.value,
		preBufferMinutes: preBufferMinutes.value,
		postBufferMinutes: postBufferMinutes.value,
		requiresAppointment: input.requiresAppointment,
		requiresVeterinarian: input.requiresVeterinarian,
		isTaxable: input.isTaxable,
		status: input.status,
		displayOrder: displayOrder.value,
	})
}

function normalizeServiceName(raw: string): Result<string, DomainValidationError> {
	const trimmed = raw.trim()
	if (trimmed.length === 0) {
		return err(new DomainValidationError("Field 'service_name' cannot be blank."))
	}
	if (trimmed.length > MAX_SERVICE_CATALOG_NAME_LENGTH) {
		return err(new DomainValidationError(`Field 'service_name' must be at most ${MAX_SERVICE_CATALOG_NAME_LENGTH} characters.`))
	}
	return ok(trimmed)
}

function normalizeDescription(raw: string | null): Result<string | null, DomainValidationError> {
	if (raw === null) {
		return ok(null)
	}
	const trimmed = raw.trim()
	if (trimmed.length === 0) {
		return ok(null)
	}
	if (trimmed.length > MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH) {
		return err(new DomainValidationError(`Field 'description' must be at most ${MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH} characters.`))
	}
	return ok(trimmed)
}

function validatePositiveSafeInt(value: number, fieldName: string): Result<number, DomainValidationError> {
	if (!Number.isSafeInteger(value) || value < 1) {
		return err(new DomainValidationError(`Field '${fieldName}' must be a positive safe integer.`))
	}
	return ok(value)
}

function validateIntRange(value: number, fieldName: string, min: number, max: number): Result<number, DomainValidationError> {
	if (!Number.isSafeInteger(value) || value < min || value > max) {
		return err(new DomainValidationError(`Field '${fieldName}' must be an integer between ${min} and ${max}.`))
	}
	return ok(value)
}
