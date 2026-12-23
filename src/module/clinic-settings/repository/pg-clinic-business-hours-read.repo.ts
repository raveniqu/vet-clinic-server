import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicBusinessHourRecord, ClinicBusinessHoursReadRepository } from "src/module/clinic-settings/use-case/query/clinic-business-hours-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { CLINIC_BUSINESS_HOURS_COLUMNS, toClinicBusinessHourRecord } from "./clinic-business-hours-row"

export class PgClinicBusinessHoursReadRepository implements ClinicBusinessHoursReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async listAll(ctx: RequestContext): Promise<Result<readonly ClinicBusinessHourRecord[], RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.roDb.selectFrom("clinic_business_hours").select(CLINIC_BUSINESS_HOURS_COLUMNS).orderBy("day_of_week", "asc").execute({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		const records: ClinicBusinessHourRecord[] = []
		for (const row of result.value) {
			const mapped = toClinicBusinessHourRecord(row)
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
