import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type {
	NormalizedNewServicePriceData,
	ServicePriceDbSnapshot,
	ServicePriceDraftColumnChanges,
	ServicePriceOverlapAdjustment,
	ServicePriceRecord,
	ServicePriceTransitionTargetStatus,
} from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceRepository } from "src/module/clinic-settings/domain/service-price.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"
import { SERVICE_PRICE_COLUMNS, SERVICE_PRICE_SNAPSHOT_COLUMNS, toServicePriceRecord, toServicePriceSnapshot } from "./service-price-row"

export class PgServicePricesRepository implements ServicePriceRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async findCatalogIdById(ctx: RequestContext, id: number): Promise<Result<number | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx.selectFrom("service_prices").select("service_catalog_id").where("id", "=", String(id)).executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return parseSafePositiveInt8(result.value.service_catalog_id, "service_prices.service_catalog_id")
	}

	async findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ServicePriceDbSnapshot | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx.selectFrom("service_prices").select(SERVICE_PRICE_SNAPSHOT_COLUMNS).where("id", "=", String(id)).forUpdate().executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return ok(null)
		}

		return toServicePriceSnapshot(result.value)
	}

	async findOverlappingActive(
		ctx: RequestContext,
		serviceCatalogId: number,
		effectiveFrom: Date,
		effectiveTo: Date | null,
		excludeId?: number
	): Promise<Result<readonly ServicePriceDbSnapshot[], RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		let qb = this.tx
			.selectFrom("service_prices")
			.select(SERVICE_PRICE_SNAPSHOT_COLUMNS)
			.where("service_catalog_id", "=", String(serviceCatalogId))
			.where("status", "=", "ACTIVE")
			.where((eb) => eb.or([eb("effective_to", "is", null), eb("effective_to", ">", effectiveFrom)]))

		if (effectiveTo !== null) {
			qb = qb.where("effective_from", "<", effectiveTo)
		}
		if (excludeId !== undefined) {
			qb = qb.where("id", "!=", String(excludeId))
		}

		const query = qb.execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		const snapshots: ServicePriceDbSnapshot[] = []
		for (const row of result.value) {
			const mapped = toServicePriceSnapshot(row)
			if (mapped.isErr()) {
				return err(mapped.error)
			}
			snapshots.push(mapped.value)
		}

		return ok(snapshots)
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

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return err(new UnexpectedError("Insert into service_prices returned no row", null))
		}

		return toServicePriceRecord(result.value)
	}

	async applyOverlapAdjustments(ctx: RequestContext, adjustments: readonly ServicePriceOverlapAdjustment[]): Promise<Result<void, RequestAbortedError | UnexpectedError>> {
		for (const adjustment of adjustments) {
			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const query = this.tx
				.updateTable("service_prices")
				.set({
					effective_to: adjustment.effectiveTo,
					status: adjustment.status,
					updated_at: sql<Date>`NOW()`,
				})
				.where("id", "=", String(adjustment.id))
				.execute({ signal: ctx.signal })

			const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
			if (result.isErr()) {
				return err(result.error)
			}
		}

		return ok(undefined)
	}

	async applyDraftUpdate(ctx: RequestContext, id: number, changes: ServicePriceDraftColumnChanges): Promise<Result<void, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const updateSet = {
			...(changes.unitPrice !== undefined ? { unit_price: changes.unitPrice.toFixed(2) } : {}),
			...(changes.priceReason !== undefined ? { price_reason: changes.priceReason } : {}),
			...(changes.effectiveFrom !== undefined ? { effective_from: changes.effectiveFrom } : {}),
			...(changes.effectiveTo !== undefined ? { effective_to: changes.effectiveTo } : {}),
			updated_at: sql<Date>`NOW()`,
		}

		const query = this.tx.updateTable("service_prices").set(updateSet).where("id", "=", String(id)).execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(undefined)
	}

	async applyStatusTransition(
		ctx: RequestContext,
		id: number,
		status: ServicePriceTransitionTargetStatus,
		effectiveTo?: Date
	): Promise<Result<void, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const updateSet = {
			status: status,
			...(effectiveTo !== undefined ? { effective_to: effectiveTo } : {}),
			updated_at: sql<Date>`NOW()`,
		}

		const query = this.tx.updateTable("service_prices").set(updateSet).where("id", "=", String(id)).execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapUnexpectedError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(undefined)
	}
}

function mapUnexpectedError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
