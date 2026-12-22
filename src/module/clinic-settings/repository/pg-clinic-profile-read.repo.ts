import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicProfileReadRepository, ClinicProfileRecord } from "src/module/clinic-settings/use-case/query/clinic-profile-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { CLINIC_PROFILE_COLUMNS, toClinicProfileRecord } from "./clinic-profile-row"

export class PgClinicProfileReadRepository implements ClinicProfileReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async getSingleton(ctx: RequestContext): Promise<Result<ClinicProfileRecord | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const query = this.roDb.selectFrom("clinic_profile").select(CLINIC_PROFILE_COLUMNS).executeTakeFirst({ signal: ctx.signal })

		const result = await ResultAsync.fromPromise(query, (error) => mapReadError(error, ctx.signal))
		if (result.isErr()) {
			return err(result.error)
		}

		const row = result.value
		if (row === undefined) {
			return ok(null)
		}

		return toClinicProfileRecord(row)
	}
}

function mapReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
