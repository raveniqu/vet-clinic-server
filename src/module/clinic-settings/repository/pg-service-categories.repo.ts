import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { ConflictError, RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type {
	NormalizedNewServiceCategoryData,
	ServiceCategoryColumnChanges,
	ServiceCategoryDbSnapshot,
	ServiceCategoryDisplayOrderUpdate,
	ServiceCategoryRecord,
} from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryReorderScope, ServiceCategoryRepository } from "src/module/clinic-settings/domain/service-category.repo"
import type { DB } from "src/shared/db/generated/db"
import {
	SERVICE_CATEGORY_COLUMNS,
	SERVICE_CATEGORY_SNAPSHOT_COLUMNS,
	type ServiceCategorySnapshotRow,
	toServiceCategoryRecord,
	toServiceCategorySnapshot,
} from "./service-category-row"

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

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return toServiceCategorySnapshot(result.value)
	}

	async findByIds(ctx: RequestContext, ids: readonly number[]): Promise<Result<readonly ServiceCategoryDbSnapshot[], RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}
		if (ids.length === 0) {
			return ok([])
		}

		const idStrings = Array.from(new Set(ids)).map(String)
		const query = this.tx.selectFrom("service_categories").select(SERVICE_CATEGORY_SNAPSHOT_COLUMNS).where("id", "in", idStrings).execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		return mapSnapshots(result.value)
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

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return toServiceCategorySnapshot(result.value)
	}

	async findByIdsForUpdate(ctx: RequestContext, ids: readonly number[]): Promise<Result<readonly ServiceCategoryDbSnapshot[], RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}
		if (ids.length === 0) {
			return ok([])
		}

		const idStrings = Array.from(new Set(ids)).map(String)
		const query = this.tx
			.selectFrom("service_categories")
			.select(SERVICE_CATEGORY_SNAPSHOT_COLUMNS)
			.where("id", "in", idStrings)
			.orderBy("id", "asc")
			.forUpdate()
			.execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		return mapSnapshots(result.value)
	}

	async findScopeForReorderForUpdate(ctx: RequestContext, parentCategoryId: number | null): Promise<Result<ServiceCategoryReorderScope, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const baseQuery = this.tx.selectFrom("service_categories").select(SERVICE_CATEGORY_SNAPSHOT_COLUMNS)
		const scopedQuery =
			parentCategoryId === null
				? baseQuery.where("parent_category_id", "is", null)
				: baseQuery.where((eb) => eb.or([eb("id", "=", String(parentCategoryId)), eb("parent_category_id", "=", String(parentCategoryId))]))
		const query = scopedQuery.orderBy("id", "asc").forUpdate().execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		const snapshotsResult = mapSnapshots(result.value)
		if (snapshotsResult.isErr()) {
			return err(snapshotsResult.error)
		}

		if (parentCategoryId === null) {
			return ok({ parent: null, siblings: snapshotsResult.value })
		}

		let parent: ServiceCategoryDbSnapshot | null = null
		const siblings: ServiceCategoryDbSnapshot[] = []
		for (const snapshot of snapshotsResult.value) {
			if (snapshot.id === parentCategoryId) {
				parent = snapshot
			} else {
				siblings.push(snapshot)
			}
		}

		return ok({ parent: parent, siblings: siblings })
	}

	async findMaxDisplayOrderByParent(ctx: RequestContext, parentCategoryId: number): Promise<Result<number | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx
			.selectFrom("service_categories")
			.select("display_order")
			.where("parent_category_id", "=", String(parentCategoryId))
			.orderBy("display_order", "desc")
			.limit(1)
			.executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return ok(result.value.display_order)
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

	async applyDisplayOrders(ctx: RequestContext, updates: readonly ServiceCategoryDisplayOrderUpdate[]): Promise<Result<void, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}
		if (updates.length === 0) {
			return ok(undefined)
		}

		const ordered = [...updates].sort((a, b) => a.id - b.id)
		for (const item of ordered) {
			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const query = this.tx
				.updateTable("service_categories")
				.set({
					display_order: item.displayOrder,
					updated_at: sql<Date>`NOW()`,
				})
				.where("id", "=", String(item.id))
				.execute({ signal: ctx.signal })

			const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
			if (result.isErr()) {
				return err(result.error)
			}
		}

		return ok(undefined)
	}
}

function mapSnapshots(rows: readonly ServiceCategorySnapshotRow[]): Result<readonly ServiceCategoryDbSnapshot[], UnexpectedError> {
	const snapshots: ServiceCategoryDbSnapshot[] = []
	for (const row of rows) {
		const mapped = toServiceCategorySnapshot(row)
		if (mapped.isErr()) {
			return err(mapped.error)
		}
		snapshots.push(mapped.value)
	}
	return ok(snapshots)
}

function mapUnexpectedError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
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
