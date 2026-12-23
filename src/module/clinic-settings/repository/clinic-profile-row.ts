import { type Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import type { ClinicProfileDbSnapshot } from "src/module/clinic-settings/domain/clinic-profile.domain"
import type { ClinicProfileRecord } from "src/module/clinic-settings/use-case/query/clinic-profile-read.repo"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

export const CLINIC_PROFILE_SNAPSHOT_COLUMNS = [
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
] as const

export const CLINIC_PROFILE_COLUMNS = [...CLINIC_PROFILE_SNAPSHOT_COLUMNS, "created_at", "updated_at"] as const

export type ClinicProfileSnapshotRow = {
	readonly id: string
	readonly clinic_name: string
	readonly license_no: string | null
	readonly tax_id: string | null
	readonly is_vat_registered: boolean
	readonly vat_rate: string
	readonly phone_no: string | null
	readonly line_oa_id: string | null
	readonly address_line: string | null
	readonly subdistrict: string | null
	readonly district: string | null
	readonly province: string | null
	readonly postal_code: string | null
}

export type ClinicProfileRow = ClinicProfileSnapshotRow & {
	readonly created_at: Date
	readonly updated_at: Date
}

export function toClinicProfileSnapshot(row: ClinicProfileSnapshotRow): Result<ClinicProfileDbSnapshot, UnexpectedError> {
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
	})
}

export function toClinicProfileRecord(row: ClinicProfileRow): Result<ClinicProfileRecord, UnexpectedError> {
	const snapshot = toClinicProfileSnapshot(row)
	if (snapshot.isErr()) {
		return err(snapshot.error)
	}

	return ok({
		...snapshot.value,
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
	})
}
