import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicBusinessHourColumnChanges, ClinicBusinessHourDbSnapshot } from "src/module/clinic-settings/domain/clinic-business-hours.domain"
import type { ClinicBusinessHoursRepository } from "src/module/clinic-settings/domain/clinic-business-hours.repo"
import type { DB } from "src/shared/db/generated/db"
import { CLINIC_BUSINESS_HOURS_SNAPSHOT_COLUMNS, toClinicBusinessHourSnapshot } from "./clinic-business-hours-row"

export class PgClinicBusinessHoursRepository implements ClinicBusinessHoursRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async findByIdsForUpdate(_ctx: RequestContext, ids: readonly number[]): Promise<Result<readonly ClinicBusinessHourDbSnapshot[], UnexpectedError>> {
		if (ids.length === 0) {
			return ok([])
		}

		const query = this.tx
			.selectFrom("clinic_business_hours")
			.select(CLINIC_BUSINESS_HOURS_SNAPSHOT_COLUMNS)
			.where(
				"id",
				"in",
				ids.map((id) => String(id))
			)
			.orderBy("id", "asc")
			.forUpdate()
			.execute()

		const result = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (result.isErr()) {
			return err(result.error)
		}

		const snapshots: ClinicBusinessHourDbSnapshot[] = []
		for (const row of result.value) {
			const mapped = toClinicBusinessHourSnapshot(row)
			if (mapped.isErr()) {
				return err(mapped.error)
			}
			snapshots.push(mapped.value)
		}

		return ok(snapshots)
	}

	async applyUpdate(_ctx: RequestContext, id: number, changes: ClinicBusinessHourColumnChanges): Promise<Result<void, UnexpectedError>> {
		const updateSet = {
			...(changes.openTime !== undefined ? { open_time: `${changes.openTime}:00` } : {}),
			...(changes.closeTime !== undefined ? { close_time: `${changes.closeTime}:00` } : {}),
			...(changes.isOpen !== undefined ? { is_open: changes.isOpen } : {}),
			updated_at: sql<Date>`NOW()`,
		}

		const query = this.tx.updateTable("clinic_business_hours").set(updateSet).where("id", "=", String(id)).execute()

		const result = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(undefined)
	}
}

function mapUnexpectedPgError(error: unknown): UnexpectedError {
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
