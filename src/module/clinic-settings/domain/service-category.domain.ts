import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export const MAX_SERVICE_CATEGORY_NAME_LENGTH = 150
export const MAX_SERVICE_CATEGORY_DESCRIPTION_LENGTH = 500
export const MAX_SERVICE_CATEGORY_DISPLAY_ORDER = 32767
export const DEFAULT_SERVICE_CATEGORY_DISPLAY_ORDER = 0
export const DEFAULT_SERVICE_CATEGORY_IS_ACTIVE = true

export type CreateServiceCategoryInput = {
	readonly name: string
	readonly description?: string | null
	readonly parentCategoryId: number
	readonly displayOrder?: number
	readonly isActive?: boolean
}

export type NormalizedNewServiceCategoryData = {
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number
	readonly isCustom: true
	readonly isActive: boolean
	readonly displayOrder: number
}

export type UpdateServiceCategoryInput = {
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number | null
	readonly displayOrder: number
	readonly isActive: boolean
}

export type NormalizedUpdateServiceCategoryData = {
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number | null
	readonly displayOrder: number
	readonly isActive: boolean
}

export type ServiceCategoryDbSnapshot = {
	readonly id: number
	readonly code: string | null
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number | null
	readonly isCustom: boolean
	readonly isActive: boolean
	readonly displayOrder: number
}

export type ServiceCategoryRecord = ServiceCategoryDbSnapshot & {
	readonly createdAt: string
	readonly updatedAt: string
}

export type ServiceCategoryColumnChanges = {
	name?: string
	description?: string | null
	parentCategoryId?: number | null
	isActive?: boolean
	displayOrder?: number
}

export type ServiceCategoryUpdatePlan = {
	readonly hasChanges: boolean
	readonly changes: ServiceCategoryColumnChanges
}

export class ServiceCategory {
	readonly id: number
	readonly code: string | null
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number | null
	readonly isCustom: boolean
	readonly isActive: boolean
	readonly displayOrder: number

	private constructor(snapshot: ServiceCategoryDbSnapshot) {
		this.id = snapshot.id
		this.code = snapshot.code
		this.name = snapshot.name
		this.description = snapshot.description
		this.parentCategoryId = snapshot.parentCategoryId
		this.isCustom = snapshot.isCustom
		this.isActive = snapshot.isActive
		this.displayOrder = snapshot.displayOrder
	}

	static fromServiceCategoryDb(snapshot: ServiceCategoryDbSnapshot): ServiceCategory {
		return new ServiceCategory(snapshot)
	}

	static validateCreate(input: CreateServiceCategoryInput): Result<NormalizedNewServiceCategoryData, DomainValidationError> {
		const name = normalizeName(input.name)
		if (name.isErr()) {
			return err(name.error)
		}

		const description = normalizeDescription(input.description ?? null)
		if (description.isErr()) {
			return err(description.error)
		}

		const parentCategoryId = validatePositiveSafeInt(input.parentCategoryId, "parent_category_id")
		if (parentCategoryId.isErr()) {
			return err(parentCategoryId.error)
		}

		const displayOrder = validateDisplayOrder(input.displayOrder ?? DEFAULT_SERVICE_CATEGORY_DISPLAY_ORDER)
		if (displayOrder.isErr()) {
			return err(displayOrder.error)
		}

		return ok({
			name: name.value,
			description: description.value,
			parentCategoryId: parentCategoryId.value,
			isCustom: true,
			isActive: input.isActive ?? DEFAULT_SERVICE_CATEGORY_IS_ACTIVE,
			displayOrder: displayOrder.value,
		})
	}

	static validateParentForCreate(parent: ServiceCategoryDbSnapshot): Result<void, DomainValidationError> {
		if (parent.isCustom || parent.parentCategoryId !== null) {
			return err(new DomainValidationError("Parent category must be a standard root category."))
		}
		return ok(undefined)
	}

	static validateUpdate(input: UpdateServiceCategoryInput): Result<NormalizedUpdateServiceCategoryData, DomainValidationError> {
		const name = normalizeName(input.name)
		if (name.isErr()) {
			return err(name.error)
		}

		const description = normalizeDescription(input.description)
		if (description.isErr()) {
			return err(description.error)
		}

		let parentCategoryId: number | null = null
		if (input.parentCategoryId !== null) {
			const parsed = validatePositiveSafeInt(input.parentCategoryId, "parent_category_id")
			if (parsed.isErr()) {
				return err(parsed.error)
			}
			parentCategoryId = parsed.value
		}

		const displayOrder = validateDisplayOrder(input.displayOrder)
		if (displayOrder.isErr()) {
			return err(displayOrder.error)
		}

		return ok({
			name: name.value,
			description: description.value,
			parentCategoryId: parentCategoryId,
			displayOrder: displayOrder.value,
			isActive: input.isActive,
		})
	}

	validateUpdateAgainstParent(next: NormalizedUpdateServiceCategoryData, parent: ServiceCategoryDbSnapshot | null): Result<void, DomainValidationError> {
		if (!this.isCustom) {
			if (next.parentCategoryId !== null) {
				return err(new DomainValidationError("Standard root category cannot have a parent category."))
			}
			if (!next.isActive) {
				return err(new DomainValidationError("Standard root category cannot be deactivated."))
			}
			return ok(undefined)
		}

		if (next.parentCategoryId === null) {
			return err(new DomainValidationError("Custom service category must specify a parent standard root category."))
		}
		if (next.parentCategoryId === this.id) {
			return err(new DomainValidationError("Service category cannot be its own parent."))
		}
		if (parent === null || parent.isCustom || parent.parentCategoryId !== null) {
			return err(new DomainValidationError("Parent category must be a standard root category."))
		}

		return ok(undefined)
	}

	planUpdate(next: NormalizedUpdateServiceCategoryData): ServiceCategoryUpdatePlan {
		const changes: ServiceCategoryColumnChanges = {}

		if (next.name !== this.name) {
			changes.name = next.name
		}
		if (next.description !== this.description) {
			changes.description = next.description
		}
		if (next.parentCategoryId !== this.parentCategoryId) {
			changes.parentCategoryId = next.parentCategoryId
		}
		if (next.isActive !== this.isActive) {
			changes.isActive = next.isActive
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

function normalizeName(raw: string): Result<string, DomainValidationError> {
	const trimmed = raw.trim()
	if (trimmed.length === 0) {
		return err(new DomainValidationError("Field 'name' cannot be blank."))
	}
	if (trimmed.length > MAX_SERVICE_CATEGORY_NAME_LENGTH) {
		return err(new DomainValidationError(`Field 'name' must be at most ${MAX_SERVICE_CATEGORY_NAME_LENGTH} characters.`))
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
	if (trimmed.length > MAX_SERVICE_CATEGORY_DESCRIPTION_LENGTH) {
		return err(new DomainValidationError(`Field 'description' must be at most ${MAX_SERVICE_CATEGORY_DESCRIPTION_LENGTH} characters.`))
	}
	return ok(trimmed)
}

function validatePositiveSafeInt(value: number, fieldName: string): Result<number, DomainValidationError> {
	if (!Number.isSafeInteger(value) || value < 1) {
		return err(new DomainValidationError(`Field '${fieldName}' must be a positive safe integer.`))
	}
	return ok(value)
}

function validateDisplayOrder(value: number): Result<number, DomainValidationError> {
	if (!Number.isSafeInteger(value) || value < 0 || value > MAX_SERVICE_CATEGORY_DISPLAY_ORDER) {
		return err(new DomainValidationError(`Field 'display_order' must be an integer between 0 and ${MAX_SERVICE_CATEGORY_DISPLAY_ORDER}.`))
	}
	return ok(value)
}
