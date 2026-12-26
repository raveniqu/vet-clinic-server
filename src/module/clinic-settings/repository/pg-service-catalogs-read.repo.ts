import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogRecord } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ListServiceCatalogsFilter, ServiceCatalogsReadRepository } from "src/module/clinic-settings/use-case/query/service-catalog-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { SERVICE_CATALOG_WITH_CATEGORY_COLUMNS, toServiceCatalogRecord } from "./service-catalog-row"

export class PgServiceCatalogsReadRepository implements ServiceCatalogsReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async list(ctx: RequestContext, filter: ListServiceCatalogsFilter): Promise<Result<readonly ServiceCatalogRecord[], RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		let qb = this.roDb
			.selectFrom("service_catalogs")
			.innerJoin("service_categories", "service_categories.id", "service_catalogs.service_category_id")
			.select(SERVICE_CATALOG_WITH_CATEGORY_COLUMNS)

		if (filter.categoryId !== null) {
			qb = qb.where("service_catalogs.service_category_id", "=", String(filter.categoryId))
		}
		if (filter.status !== null) {
			qb = qb.where("service_catalogs.status", "=", filter.status)
		}

		const query = qb.orderBy("service_catalogs.display_order", "asc").orderBy("service_catalogs.id", "asc").execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		const records: ServiceCatalogRecord[] = []
		for (const row of result.value) {
			const mapped = toServiceCatalogRecord(row)
			if (mapped.isErr()) {
				return err(mapped.error)
			}
			records.push(mapped.value)
		}

		return ok(records)
	}

	async findById(ctx: RequestContext, id: number): Promise<Result<ServiceCatalogRecord | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.roDb
			.selectFrom("service_catalogs")
			.innerJoin("service_categories", "service_categories.id", "service_catalogs.service_category_id")
			.select(SERVICE_CATALOG_WITH_CATEGORY_COLUMNS)
			.where("service_catalogs.id", "=", String(id))
			.executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return toServiceCatalogRecord(result.value)
	}
}

function mapReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
