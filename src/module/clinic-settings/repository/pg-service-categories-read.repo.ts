import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"
import type { ListServiceCategoriesFilter, ServiceCategoriesReadRepository } from "src/module/clinic-settings/use-case/query/service-category-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { SERVICE_CATEGORY_COLUMNS, toServiceCategoryRecord } from "./service-category-row"

export class PgServiceCategoriesReadRepository implements ServiceCategoriesReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async list(ctx: RequestContext, filter: ListServiceCategoriesFilter): Promise<Result<readonly ServiceCategoryRecord[], RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		let qb = this.roDb.selectFrom("service_categories").select(SERVICE_CATEGORY_COLUMNS)
		if (filter.isActive !== null) {
			qb = qb.where("is_active", "=", filter.isActive)
		}

		const query = qb.orderBy("display_order", "asc").orderBy("id", "asc").execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		const records: ServiceCategoryRecord[] = []
		for (const row of result.value) {
			const mapped = toServiceCategoryRecord(row)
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
