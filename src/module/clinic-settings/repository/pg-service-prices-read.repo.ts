import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServicePriceRecord } from "src/module/clinic-settings/domain/service-price.domain"
import type { ListServicePricesFilter, ServicePricesReadRepository } from "src/module/clinic-settings/use-case/query/service-price-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { SERVICE_PRICE_COLUMNS, toServicePriceRecord } from "./service-price-row"

export class PgServicePricesReadRepository implements ServicePricesReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async list(ctx: RequestContext, filter: ListServicePricesFilter): Promise<Result<readonly ServicePriceRecord[], RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		let qb = this.roDb.selectFrom("service_prices").select(SERVICE_PRICE_COLUMNS)

		if (filter.serviceCatalogId !== null) {
			qb = qb.where("service_catalog_id", "=", String(filter.serviceCatalogId))
		}
		if (filter.status !== null) {
			qb = qb.where("status", "=", filter.status)
		}

		const query = qb.orderBy("effective_from", "desc").orderBy("id", "desc").execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		const records: ServicePriceRecord[] = []
		for (const row of result.value) {
			const mapped = toServicePriceRecord(row)
			if (mapped.isErr()) {
				return err(mapped.error)
			}
			records.push(mapped.value)
		}

		return ok(records)
	}
}

function mapReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
