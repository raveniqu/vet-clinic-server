import type { Kysely } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicProfileReadRepository, ClinicProfileRecord } from "src/module/clinic-settings/use-case/query/clinic-profile-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

const CLINIC_PROFILE_COLUMNS = [
	"id",
	"clinic_name",
	"license_no",
	"tax_id",
	"is_vat_registered",
	"vat_rate",
	"phone_no",
	"line_oa_id",
	"address_line",
	"subdistrict",
	"district",
	"province",
	"postal_code",
	"created_at",
	"updated_at",
] as const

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

		const idResult = parseSafePositiveInt8(row.id, "clinic_profile.id")
		if (idResult.isErr()) {
			return err(idResult.error)
		}

		const vatRate = Number(row.vat_rate)
		if (!Number.isFinite(vatRate)) {
			return err(new UnexpectedError("Invalid numeric value for clinic_profile.vat_rate", row.vat_rate))
		}

		return ok({
			id: idResult.value,
			clinicName: row.clinic_name,
			licenseNo: row.license_no,
			taxId: row.tax_id,
			isVatRegistered: row.is_vat_registered,
			vatRate: vatRate,
			phoneNo: row.phone_no,
			lineOaId: row.line_oa_id,
			addressLine: row.address_line,
			subdistrict: row.subdistrict,
			district: row.district,
			province: row.province,
			postalCode: row.postal_code,
			createdAt: row.created_at.toISOString(),
			updatedAt: row.updated_at.toISOString(),
		})
	}
}

function mapReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}
