import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicProfileColumnChanges, ClinicProfileDbSnapshot } from "src/module/clinic-settings/domain/clinic-profile.domain"
import type { ClinicProfileRepository } from "src/module/clinic-settings/domain/clinic-profile.repo"
import type { DB } from "src/shared/db/generated/db"
import { CLINIC_PROFILE_SNAPSHOT_COLUMNS, toClinicProfileSnapshot } from "./clinic-profile-row"

export class PgClinicProfileRepository implements ClinicProfileRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async findByIdForUpdate(_ctx: RequestContext, id: number): Promise<Result<ClinicProfileDbSnapshot | null, UnexpectedError>> {
		const query = this.tx.selectFrom("clinic_profile").select(CLINIC_PROFILE_SNAPSHOT_COLUMNS).where("id", "=", String(id)).forUpdate().executeTakeFirst()

		const result = await ResultAsync.fromPromise(query, mapUnexpectedPgError)
		if (result.isErr()) {
			return err(result.error)
		}

		const row = result.value
		if (row === undefined) {
			return ok(null)
		}

		return toClinicProfileSnapshot(row)
	}

	async applyUpdate(_ctx: RequestContext, id: number, changes: ClinicProfileColumnChanges): Promise<Result<void, UnexpectedError>> {
		const updateSet = {
			...(changes.clinicName !== undefined ? { clinic_name: changes.clinicName } : {}),
			...(changes.licenseNo !== undefined ? { license_no: changes.licenseNo } : {}),
			...(changes.taxId !== undefined ? { tax_id: changes.taxId } : {}),
			...(changes.isVatRegistered !== undefined ? { is_vat_registered: changes.isVatRegistered } : {}),
			...(changes.vatRate !== undefined ? { vat_rate: changes.vatRate.toFixed(2) } : {}),
			...(changes.phoneNo !== undefined ? { phone_no: changes.phoneNo } : {}),
			...(changes.lineOaId !== undefined ? { line_oa_id: changes.lineOaId } : {}),
			...(changes.addressLine !== undefined ? { address_line: changes.addressLine } : {}),
			...(changes.subdistrict !== undefined ? { subdistrict: changes.subdistrict } : {}),
			...(changes.district !== undefined ? { district: changes.district } : {}),
			...(changes.province !== undefined ? { province: changes.province } : {}),
			...(changes.postalCode !== undefined ? { postal_code: changes.postalCode } : {}),
			updated_at: sql<Date>`NOW()`,
		}

		const query = this.tx.updateTable("clinic_profile").set(updateSet).where("id", "=", String(id)).execute()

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
