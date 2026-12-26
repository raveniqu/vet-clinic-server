import type { Transaction } from "kysely"
import { type Result, ResultAsync, err } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { NormalizedNewServicePriceData, ServicePriceRecord } from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceRepository } from "src/module/clinic-settings/domain/service-price.repo"
import type { DB } from "src/shared/db/generated/db"
import { SERVICE_PRICE_COLUMNS, toServicePriceRecord } from "./service-price-row"

export class PgServicePricesRepository implements ServicePriceRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async create(ctx: RequestContext, serviceCatalogId: number, data: NormalizedNewServicePriceData): Promise<Result<ServicePriceRecord, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx
			.insertInto("service_prices")
			.values({
				service_catalog_id: String(serviceCatalogId),
				unit_price: data.unitPrice.toFixed(2),
				price_reason: data.priceReason,
				effective_from: data.effectiveFrom,
				effective_to: data.effectiveTo,
				status: data.status,
			})
			.returning(SERVICE_PRICE_COLUMNS)
			.executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedWriteError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return err(new UnexpectedError("Insert into service_prices returned no row", null))
		}

		return toServicePriceRecord(result.value)
	}
}

function mapUnexpectedWriteError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
