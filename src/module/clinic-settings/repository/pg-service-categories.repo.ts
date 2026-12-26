import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { ConflictError, RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type {
	NormalizedNewServiceCategoryData,
	ServiceCategoryColumnChanges,
	ServiceCategoryDbSnapshot,
	ServiceCategoryRecord,
} from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryRepository } from "src/module/clinic-settings/domain/service-category.repo"
import type { DB } from "src/shared/db/generated/db"
import { SERVICE_CATEGORY_COLUMNS, SERVICE_CATEGORY_SNAPSHOT_COLUMNS, toServiceCategoryRecord, toServiceCategorySnapshot } from "./service-category-row"

const SERVICE_CATEGORY_CONFLICT_MESSAGES: Record<string, string> = {
	uq_service_categories_name_lower: "A service category with this name already exists.",
}

export class PgServiceCategoriesRepository implements ServiceCategoryRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async findById(ctx: RequestContext, id: number): Promise<Result<ServiceCategoryDbSnapshot | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx.selectFrom("service_categories").select(SERVICE_CATEGORY_SNAPSHOT_COLUMNS).where("id", "=", String(id)).executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return toServiceCategorySnapshot(result.value)
	}

	async findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ServiceCategoryDbSnapshot | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx
			.selectFrom("service_categories")
			.select(SERVICE_CATEGORY_SNAPSHOT_COLUMNS)
			.where("id", "=", String(id))
			.forUpdate()
			.executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return toServiceCategorySnapshot(result.value)
	}

	async create(ctx: RequestContext, data: NormalizedNewServiceCategoryData): Promise<Result<ServiceCategoryRecord, ConflictError | RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx
			.insertInto("service_categories")
			.values({
				code: null,
				name: data.name,
				description: data.description,
				parent_category_id: String(data.parentCategoryId),
				is_custom: true,
				is_active: data.isActive,
				display_order: data.displayOrder,
			})
			.returning(SERVICE_CATEGORY_COLUMNS)
			.executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapWriteError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return err(new UnexpectedError("Insert into service_categories returned no row", null))
		}

		return toServiceCategoryRecord(result.value)
	}

	async applyUpdate(ctx: RequestContext, id: number, changes: ServiceCategoryColumnChanges): Promise<Result<void, ConflictError | RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const updateSet = {
			...(changes.name !== undefined ? { name: changes.name } : {}),
			...(changes.description !== undefined ? { description: changes.description } : {}),
			...(changes.parentCategoryId !== undefined ? { parent_category_id: changes.parentCategoryId === null ? null : String(changes.parentCategoryId) } : {}),
			...(changes.isActive !== undefined ? { is_active: changes.isActive } : {}),
			...(changes.displayOrder !== undefined ? { display_order: changes.displayOrder } : {}),
			updated_at: sql<Date>`NOW()`,
		}

		const query = this.tx.updateTable("service_categories").set(updateSet).where("id", "=", String(id)).execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapWriteError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(undefined)
	}
}

function mapUnexpectedReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

function mapWriteError(error: unknown, signal: AbortSignal): ConflictError | RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	if (mapped instanceof ConflictError && mapped.constraint !== null) {
		const message = SERVICE_CATEGORY_CONFLICT_MESSAGES[mapped.constraint]
		if (message !== undefined) {
			return new ConflictError(message, mapped.constraint)
		}
		return new UnexpectedError(mapped.message, error)
	}
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
