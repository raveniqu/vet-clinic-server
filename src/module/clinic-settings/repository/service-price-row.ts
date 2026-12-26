import { type Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import { type ServicePriceRecord, isServicePriceStatus } from "src/module/clinic-settings/domain/service-price.domain"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

export const SERVICE_PRICE_COLUMNS = ["id", "service_catalog_id", "unit_price", "price_reason", "effective_from", "effective_to", "status", "created_at", "updated_at"] as const

export type ServicePriceRow = {
	readonly id: string
	readonly service_catalog_id: string
	readonly unit_price: string
	readonly price_reason: string | null
	readonly effective_from: Date
	readonly effective_to: Date | null
	readonly status: string
	readonly created_at: Date
	readonly updated_at: Date
}

export function toServicePriceRecord(row: ServicePriceRow): Result<ServicePriceRecord, UnexpectedError> {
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
		effectiveFrom: row.effective_from.toISOString(),
		effectiveTo: row.effective_to === null ? null : row.effective_to.toISOString(),
		status: row.status,
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
	})
}
