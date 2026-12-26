import { type Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import { type ServicePriceDbSnapshot, type ServicePriceRecord, isServicePriceStatus } from "src/module/clinic-settings/domain/service-price.domain"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

export const SERVICE_PRICE_SNAPSHOT_COLUMNS = ["id", "service_catalog_id", "unit_price", "price_reason", "effective_from", "effective_to", "status"] as const

export const SERVICE_PRICE_COLUMNS = [...SERVICE_PRICE_SNAPSHOT_COLUMNS, "created_at", "updated_at"] as const

export type ServicePriceSnapshotRow = {
	readonly id: string
	readonly service_catalog_id: string
	readonly unit_price: string
	readonly price_reason: string | null
	readonly effective_from: Date
	readonly effective_to: Date | null
	readonly status: string
}

export type ServicePriceRow = ServicePriceSnapshotRow & {
	readonly created_at: Date
	readonly updated_at: Date
}

export function toServicePriceSnapshot(row: ServicePriceSnapshotRow): Result<ServicePriceDbSnapshot, UnexpectedError> {
	const idResult = parseSafePositiveInt8(row.id, "service_prices.id")
	if (idResult.isErr()) {
		return err(idResult.error)
	}

	const catalogIdResult = parseSafePositiveInt8(row.service_catalog_id, "service_prices.service_catalog_id")
	if (catalogIdResult.isErr()) {
		return err(catalogIdResult.error)
	}

	const unitPrice = Number(row.unit_price)
	if (!Number.isFinite(unitPrice) || unitPrice < 0) {
		return err(new UnexpectedError("Invalid numeric value for service_prices.unit_price", row.unit_price))
	}

	if (!isServicePriceStatus(row.status)) {
		return err(new UnexpectedError("Invalid value for service_prices.status", row.status))
	}

	return ok({
		id: idResult.value,
		serviceCatalogId: catalogIdResult.value,
		unitPrice: unitPrice === 0 ? 0 : unitPrice,
		priceReason: row.price_reason,
		effectiveFrom: row.effective_from,
		effectiveTo: row.effective_to,
		status: row.status,
	})
}

export function toServicePriceRecord(row: ServicePriceRow): Result<ServicePriceRecord, UnexpectedError> {
	const snapshot = toServicePriceSnapshot(row)
	if (snapshot.isErr()) {
		return err(snapshot.error)
	}

	return ok({
		id: snapshot.value.id,
		serviceCatalogId: snapshot.value.serviceCatalogId,
		unitPrice: snapshot.value.unitPrice,
		priceReason: snapshot.value.priceReason,
		effectiveFrom: snapshot.value.effectiveFrom.toISOString(),
		effectiveTo: snapshot.value.effectiveTo === null ? null : snapshot.value.effectiveTo.toISOString(),
		status: snapshot.value.status,
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
	})
}
