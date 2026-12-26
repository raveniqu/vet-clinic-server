import { type Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import { MAX_SERVICE_CATEGORY_DISPLAY_ORDER, type ServiceCategoryDbSnapshot, type ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

export const SERVICE_CATEGORY_SNAPSHOT_COLUMNS = ["id", "code", "name", "description", "parent_category_id", "is_custom", "is_active", "display_order"] as const

export const SERVICE_CATEGORY_COLUMNS = [...SERVICE_CATEGORY_SNAPSHOT_COLUMNS, "created_at", "updated_at"] as const

export type ServiceCategorySnapshotRow = {
	readonly id: string
	readonly code: string | null
	readonly name: string
	readonly description: string | null
	readonly parent_category_id: string | null
	readonly is_custom: boolean
	readonly is_active: boolean
	readonly display_order: number
}

export type ServiceCategoryRow = ServiceCategorySnapshotRow & {
	readonly created_at: Date
	readonly updated_at: Date
}

export function toServiceCategorySnapshot(row: ServiceCategorySnapshotRow): Result<ServiceCategoryDbSnapshot, UnexpectedError> {
	const idResult = parseSafePositiveInt8(row.id, "service_categories.id")
	if (idResult.isErr()) {
		return err(idResult.error)
	}

	let parentCategoryId: number | null = null
	if (row.parent_category_id !== null) {
		const parentIdResult = parseSafePositiveInt8(row.parent_category_id, "service_categories.parent_category_id")
		if (parentIdResult.isErr()) {
			return err(parentIdResult.error)
		}
		parentCategoryId = parentIdResult.value
	}

	if (!Number.isInteger(row.display_order) || row.display_order < 0 || row.display_order > MAX_SERVICE_CATEGORY_DISPLAY_ORDER) {
		return err(new UnexpectedError("Invalid value for service_categories.display_order", row.display_order))
	}

	return ok({
		id: idResult.value,
		code: row.code,
		name: row.name,
		description: row.description,
		parentCategoryId: parentCategoryId,
		isCustom: row.is_custom,
		isActive: row.is_active,
		displayOrder: row.display_order,
	})
}

export function toServiceCategoryRecord(row: ServiceCategoryRow): Result<ServiceCategoryRecord, UnexpectedError> {
	const snapshot = toServiceCategorySnapshot(row)
	if (snapshot.isErr()) {
		return err(snapshot.error)
	}

	return ok({
		...snapshot.value,
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
	})
}
