import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export const MAX_SERVICE_CATEGORY_NAME_LENGTH = 150
export const MAX_SERVICE_CATEGORY_DESCRIPTION_LENGTH = 500
export const MAX_SERVICE_CATEGORY_DISPLAY_ORDER = 32767
export const SERVICE_CATEGORY_DISPLAY_ORDER_STEP = 10
// floor(32767 / 10) keeps reordered targets (index + 1) * 10 within SMALLINT max.
export const MAX_REORDERABLE_SERVICE_CATEGORIES = 3276
export const SERVICE_CATEGORY_LINKED_CATALOG_MESSAGE = "Service category cannot be deleted because it is used by one or more service catalogs."

export type CreateServiceCategoryInput = {
	readonly name: string
	readonly description?: string | null
	readonly parentCategoryId: number
}

export type ValidatedCreateServiceCategoryData = {
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number
	readonly isCustom: true
}

export type NormalizedNewServiceCategoryData = ValidatedCreateServiceCategoryData & {
	readonly displayOrder: number
}

export type UpdateServiceCategoryInput = {
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number | null
}

export type NormalizedUpdateServiceCategoryData = {
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number | null
}

export type ReorderServiceCategoriesInput = {
	readonly parentCategoryId: number | null
	readonly sortedIds: readonly number[]
}

export type ServiceCategoryDisplayOrderUpdate = {
	readonly id: number
	readonly displayOrder: number
}

export type ServiceCategoryDbSnapshot = {
	readonly id: number
	readonly code: string | null
	readonly name: string
	readonly description: string | null
	readonly parentCategoryId: number | null
	readonly isCustom: boolean
	readonly displayOrder: number
}

export type ServiceCategoryRecord = ServiceCategoryDbSnapshot & {
	readonly createdAt: string
	readonly updatedAt: string
}

export type ServiceCategoryTreeNode = ServiceCategoryRecord & {
	readonly subcategories: readonly ServiceCategoryRecord[]
}

export type ServiceCategoryColumnChanges = {
	name?: string
	description?: string | null
	parentCategoryId?: number | null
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
	readonly displayOrder: number

	private constructor(snapshot: ServiceCategoryDbSnapshot) {
		this.id = snapshot.id
		this.code = snapshot.code
		this.name = snapshot.name
		this.description = snapshot.description
		this.parentCategoryId = snapshot.parentCategoryId
		this.isCustom = snapshot.isCustom
		this.displayOrder = snapshot.displayOrder
	}

	static fromServiceCategoryDb(snapshot: ServiceCategoryDbSnapshot): ServiceCategory {
		return new ServiceCategory(snapshot)
	}

	static validateCreate(input: CreateServiceCategoryInput): Result<ValidatedCreateServiceCategoryData, DomainValidationError> {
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

		return ok({
			name: name.value,
			description: description.value,
			parentCategoryId: parentCategoryId.value,
			isCustom: true,
		})
	}

	static computeNextSiblingDisplayOrder(maxDisplayOrder: number | null): Result<number, DomainValidationError> {
		if (maxDisplayOrder === null) {
			return ok(SERVICE_CATEGORY_DISPLAY_ORDER_STEP)
		}
		if (maxDisplayOrder + SERVICE_CATEGORY_DISPLAY_ORDER_STEP <= MAX_SERVICE_CATEGORY_DISPLAY_ORDER) {
			return ok(maxDisplayOrder + SERVICE_CATEGORY_DISPLAY_ORDER_STEP)
		}
		if (maxDisplayOrder < MAX_SERVICE_CATEGORY_DISPLAY_ORDER) {
			return ok(maxDisplayOrder + 1)
		}
		return err(new DomainValidationError(`Display order has reached the maximum value of ${MAX_SERVICE_CATEGORY_DISPLAY_ORDER}.`))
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

		return ok({
			name: name.value,
			description: description.value,
			parentCategoryId: parentCategoryId,
		})
	}

	static validateReorder(input: ReorderServiceCategoriesInput): Result<ReorderServiceCategoriesInput, DomainValidationError> {
		let parentCategoryId: number | null = null
		if (input.parentCategoryId !== null) {
			const parsed = validatePositiveSafeInt(input.parentCategoryId, "parent_category_id")
			if (parsed.isErr()) {
				return err(parsed.error)
			}
			parentCategoryId = parsed.value
		}

		if (input.sortedIds.length < 1 || input.sortedIds.length > MAX_REORDERABLE_SERVICE_CATEGORIES) {
			return err(new DomainValidationError(`Field 'sorted_ids' must contain between 1 and ${MAX_REORDERABLE_SERVICE_CATEGORIES} items.`))
		}

		const seen = new Set<number>()
		const normalizedIds: number[] = []
		for (const rawId of input.sortedIds) {
			const parsedId = validatePositiveSafeInt(rawId, "sorted_ids")
			if (parsedId.isErr()) {
				return err(parsedId.error)
			}
			if (seen.has(parsedId.value)) {
				return err(new DomainValidationError("Field 'sorted_ids' must not contain duplicate IDs."))
			}
			seen.add(parsedId.value)
			normalizedIds.push(parsedId.value)
		}

		return ok({
			parentCategoryId: parentCategoryId,
			sortedIds: normalizedIds,
		})
	}

	static validateReorderParent(parent: ServiceCategoryDbSnapshot): Result<void, DomainValidationError> {
		if (parent.isCustom || parent.parentCategoryId !== null) {
			return err(new DomainValidationError("Target parent category must be a standard root category."))
		}
		return ok(undefined)
	}

	static planReorder(sortedIds: readonly number[], siblings: readonly ServiceCategoryDbSnapshot[]): Result<readonly ServiceCategoryDisplayOrderUpdate[], DomainValidationError> {
		const siblingById = new Map<number, ServiceCategoryDbSnapshot>()
		for (const sibling of siblings) {
			siblingById.set(sibling.id, sibling)
		}

		const seen = new Set<number>()
		const updates: ServiceCategoryDisplayOrderUpdate[] = []
		for (const [i, id] of sortedIds.entries()) {
			if (seen.has(id)) {
				return err(new DomainValidationError("Field 'sorted_ids' must not contain duplicate IDs."))
			}
			seen.add(id)

			const existing = siblingById.get(id)
			if (existing === undefined) {
				return err(new DomainValidationError("All service category IDs must belong to the target parent."))
			}

			const target = (i + 1) * SERVICE_CATEGORY_DISPLAY_ORDER_STEP
			if (existing.displayOrder !== target) {
				updates.push({ id: id, displayOrder: target })
			}
		}

		if (seen.size !== siblings.length) {
			return err(new DomainValidationError("Field 'sorted_ids' must include all sibling categories under the target parent."))
		}

		return ok(updates)
	}

	validateUpdateAgainstParent(next: NormalizedUpdateServiceCategoryData, parent: ServiceCategoryDbSnapshot | null): Result<void, DomainValidationError> {
		if (!this.isCustom) {
			if (next.parentCategoryId !== null) {
				return err(new DomainValidationError("Standard root category cannot have a parent category."))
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

	validateDelete(): Result<void, DomainValidationError> {
		if (!this.isCustom || this.parentCategoryId === null) {
			return err(new DomainValidationError("Standard root service category cannot be deleted."))
		}
		return ok(undefined)
	}

	planUpdate(next: NormalizedUpdateServiceCategoryData, nextDisplayOrder?: number): ServiceCategoryUpdatePlan {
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
		if (nextDisplayOrder !== undefined && nextDisplayOrder !== this.displayOrder) {
			changes.displayOrder = nextDisplayOrder
		}

		return {
			hasChanges: Object.keys(changes).length > 0,
			changes: changes,
		}
	}
}

export function buildServiceCategoryTree(records: readonly ServiceCategoryRecord[]): ServiceCategoryTreeNode[] {
	const roots: ServiceCategoryRecord[] = []
	const subcategoriesByParent = new Map<number, ServiceCategoryRecord[]>()

	for (const record of records) {
		if (record.parentCategoryId === null) {
			roots.push(record)
			subcategoriesByParent.set(record.id, [])
		}
	}

	for (const record of records) {
		if (record.parentCategoryId !== null) {
			const bucket = subcategoriesByParent.get(record.parentCategoryId)
			if (bucket !== undefined) {
				bucket.push(record)
			}
		}
	}

	return roots.map((root) => ({
		...root,
		subcategories: subcategoriesByParent.get(root.id) ?? [],
	}))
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
