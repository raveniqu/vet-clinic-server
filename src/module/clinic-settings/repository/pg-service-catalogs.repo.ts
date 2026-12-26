import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { ConflictError, RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type {
	NormalizedNewServiceCatalogData,
	ServiceCatalogColumnChanges,
	ServiceCatalogCreatedRecord,
	ServiceCatalogDbSnapshot,
} from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServiceCatalogRepository } from "src/module/clinic-settings/domain/service-catalog.repo"
import type { DB } from "src/shared/db/generated/db"
import { SERVICE_CATALOG_COLUMNS, SERVICE_CATALOG_SNAPSHOT_COLUMNS, toServiceCatalogCreatedRecord, toServiceCatalogSnapshot } from "./service-catalog-row"

const SERVICE_CATALOG_CONFLICT_MESSAGES: Record<string, string> = {
	uq_service_catalogs_category_name_lower: "A service catalog with this name already exists in this category.",
}

export class PgServiceCatalogsRepository implements ServiceCatalogRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ServiceCatalogDbSnapshot | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx
			.selectFrom("service_catalogs")
			.select(SERVICE_CATALOG_SNAPSHOT_COLUMNS)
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

		return toServiceCatalogSnapshot(result.value)
	}

	async create(ctx: RequestContext, data: NormalizedNewServiceCatalogData): Promise<Result<ServiceCatalogCreatedRecord, ConflictError | RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.tx
			.insertInto("service_catalogs")
			.values({
				service_name: data.serviceName,
				service_category_id: String(data.serviceCategoryId),
				description: data.description,
				service_duration_minutes: data.serviceDurationMinutes,
				pre_buffer_minutes: data.preBufferMinutes,
				post_buffer_minutes: data.postBufferMinutes,
				requires_appointment: data.requiresAppointment,
				requires_veterinarian: data.requiresVeterinarian,
				is_taxable: data.isTaxable,
				status: data.status,
				display_order: data.displayOrder,
			})
			.returning(SERVICE_CATALOG_COLUMNS)
			.executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapWriteError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === undefined) {
			return err(new UnexpectedError("Insert into service_catalogs returned no row", null))
		}

		return toServiceCatalogCreatedRecord(result.value)
	}

	async applyUpdate(ctx: RequestContext, id: number, changes: ServiceCatalogColumnChanges): Promise<Result<void, ConflictError | RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const updateSet = {
			...(changes.serviceName !== undefined ? { service_name: changes.serviceName } : {}),
			...(changes.serviceCategoryId !== undefined ? { service_category_id: String(changes.serviceCategoryId) } : {}),
			...(changes.description !== undefined ? { description: changes.description } : {}),
			...(changes.serviceDurationMinutes !== undefined ? { service_duration_minutes: changes.serviceDurationMinutes } : {}),
			...(changes.preBufferMinutes !== undefined ? { pre_buffer_minutes: changes.preBufferMinutes } : {}),
			...(changes.postBufferMinutes !== undefined ? { post_buffer_minutes: changes.postBufferMinutes } : {}),
			...(changes.requiresAppointment !== undefined ? { requires_appointment: changes.requiresAppointment } : {}),
			...(changes.requiresVeterinarian !== undefined ? { requires_veterinarian: changes.requiresVeterinarian } : {}),
			...(changes.isTaxable !== undefined ? { is_taxable: changes.isTaxable } : {}),
			...(changes.status !== undefined ? { status: changes.status } : {}),
			...(changes.displayOrder !== undefined ? { display_order: changes.displayOrder } : {}),
			updated_at: sql<Date>`NOW()`,
		}

		const query = this.tx.updateTable("service_catalogs").set(updateSet).where("id", "=", String(id)).execute({ signal: ctx.signal })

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
		const message = SERVICE_CATALOG_CONFLICT_MESSAGES[mapped.constraint]
		if (message !== undefined) {
			return new ConflictError(message, mapped.constraint)
		}
		return new UnexpectedError(mapped.message, error)
	}
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
