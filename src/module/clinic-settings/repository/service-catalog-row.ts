import { type Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import {
	MAX_SERVICE_BUFFER_MINUTES,
	MAX_SERVICE_CATALOG_DISPLAY_ORDER,
	MAX_SERVICE_DURATION_MINUTES,
	MIN_SERVICE_BUFFER_MINUTES,
	MIN_SERVICE_DURATION_MINUTES,
	type ServiceCatalogCreatedRecord,
	type ServiceCatalogDbSnapshot,
	type ServiceCatalogRecord,
	isServiceCatalogStatus,
} from "src/module/clinic-settings/domain/service-catalog.domain"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

export const SERVICE_CATALOG_SNAPSHOT_COLUMNS = [
	"id",
	"service_name",
	"service_category_id",
	"description",
	"service_duration_minutes",
	"pre_buffer_minutes",
	"post_buffer_minutes",
	"requires_appointment",
	"requires_veterinarian",
	"is_taxable",
	"status",
	"display_order",
] as const

export const SERVICE_CATALOG_COLUMNS = [...SERVICE_CATALOG_SNAPSHOT_COLUMNS, "created_at", "updated_at"] as const

export const SERVICE_CATALOG_WITH_CATEGORY_COLUMNS = [
	"service_catalogs.id",
	"service_catalogs.service_name",
	"service_catalogs.service_category_id",
	"service_catalogs.description",
	"service_catalogs.service_duration_minutes",
	"service_catalogs.pre_buffer_minutes",
	"service_catalogs.post_buffer_minutes",
	"service_catalogs.requires_appointment",
	"service_catalogs.requires_veterinarian",
	"service_catalogs.is_taxable",
	"service_catalogs.status",
	"service_catalogs.display_order",
	"service_catalogs.created_at",
	"service_catalogs.updated_at",
	"service_categories.code",
] as const

export type ServiceCatalogSnapshotRow = {
	readonly id: string
	readonly service_name: string
	readonly service_category_id: string
	readonly description: string | null
	readonly service_duration_minutes: number
	readonly pre_buffer_minutes: number
	readonly post_buffer_minutes: number
	readonly requires_appointment: boolean
	readonly requires_veterinarian: boolean
	readonly is_taxable: boolean
	readonly status: string
	readonly display_order: number
}

export type ServiceCatalogRow = ServiceCatalogSnapshotRow & {
	readonly created_at: Date
	readonly updated_at: Date
}

export type ServiceCatalogWithCategoryRow = ServiceCatalogRow & {
	readonly code: string | null
}

export function toServiceCatalogSnapshot(row: ServiceCatalogSnapshotRow): Result<ServiceCatalogDbSnapshot, UnexpectedError> {
	const idResult = parseSafePositiveInt8(row.id, "service_catalogs.id")
	if (idResult.isErr()) {
		return err(idResult.error)
	}

	const categoryIdResult = parseSafePositiveInt8(row.service_category_id, "service_catalogs.service_category_id")
	if (categoryIdResult.isErr()) {
		return err(categoryIdResult.error)
	}

	if (
		!Number.isInteger(row.service_duration_minutes) ||
		row.service_duration_minutes < MIN_SERVICE_DURATION_MINUTES ||
		row.service_duration_minutes > MAX_SERVICE_DURATION_MINUTES
	) {
		return err(new UnexpectedError("Invalid value for service_catalogs.service_duration_minutes", row.service_duration_minutes))
	}
	if (!Number.isInteger(row.pre_buffer_minutes) || row.pre_buffer_minutes < MIN_SERVICE_BUFFER_MINUTES || row.pre_buffer_minutes > MAX_SERVICE_BUFFER_MINUTES) {
		return err(new UnexpectedError("Invalid value for service_catalogs.pre_buffer_minutes", row.pre_buffer_minutes))
	}
	if (!Number.isInteger(row.post_buffer_minutes) || row.post_buffer_minutes < MIN_SERVICE_BUFFER_MINUTES || row.post_buffer_minutes > MAX_SERVICE_BUFFER_MINUTES) {
		return err(new UnexpectedError("Invalid value for service_catalogs.post_buffer_minutes", row.post_buffer_minutes))
	}
	if (!isServiceCatalogStatus(row.status)) {
		return err(new UnexpectedError("Invalid value for service_catalogs.status", row.status))
	}
	if (!Number.isInteger(row.display_order) || row.display_order < 0 || row.display_order > MAX_SERVICE_CATALOG_DISPLAY_ORDER) {
		return err(new UnexpectedError("Invalid value for service_catalogs.display_order", row.display_order))
	}

	return ok({
		id: idResult.value,
		serviceName: row.service_name,
		serviceCategoryId: categoryIdResult.value,
		description: row.description,
		serviceDurationMinutes: row.service_duration_minutes,
		preBufferMinutes: row.pre_buffer_minutes,
		postBufferMinutes: row.post_buffer_minutes,
		requiresAppointment: row.requires_appointment,
		requiresVeterinarian: row.requires_veterinarian,
		isTaxable: row.is_taxable,
		status: row.status,
		displayOrder: row.display_order,
	})
}

export function toServiceCatalogCreatedRecord(row: ServiceCatalogRow): Result<ServiceCatalogCreatedRecord, UnexpectedError> {
	const snapshot = toServiceCatalogSnapshot(row)
	if (snapshot.isErr()) {
		return err(snapshot.error)
	}

	return ok({
		...snapshot.value,
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
	})
}

export function toServiceCatalogRecord(row: ServiceCatalogWithCategoryRow): Result<ServiceCatalogRecord, UnexpectedError> {
	const created = toServiceCatalogCreatedRecord(row)
	if (created.isErr()) {
		return err(created.error)
	}

	return ok({
		...created.value,
		categoryCode: row.code,
	})
}
