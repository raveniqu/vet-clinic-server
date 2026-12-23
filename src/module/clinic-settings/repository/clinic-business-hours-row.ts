import { type Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import { type ClinicBusinessHourDbSnapshot, HH_MM_PATTERN } from "src/module/clinic-settings/domain/clinic-business-hours.domain"
import type { ClinicBusinessHourRecord } from "src/module/clinic-settings/use-case/query/clinic-business-hours-read.repo"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

const PG_TIME_TO_HHMM_PATTERN = /^((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/

export const CLINIC_BUSINESS_HOURS_SNAPSHOT_COLUMNS = ["id", "day_of_week", "open_time", "close_time", "is_open"] as const

export const CLINIC_BUSINESS_HOURS_COLUMNS = [...CLINIC_BUSINESS_HOURS_SNAPSHOT_COLUMNS, "created_at", "updated_at"] as const

export type ClinicBusinessHourSnapshotRow = {
	readonly id: string
	readonly day_of_week: number
	readonly open_time: string
	readonly close_time: string
	readonly is_open: boolean
}

export type ClinicBusinessHourRow = ClinicBusinessHourSnapshotRow & {
	readonly created_at: Date
	readonly updated_at: Date
}

function formatPgTimeToHHmm(value: string, fieldName: string): Result<string, UnexpectedError> {
	const match = value.match(PG_TIME_TO_HHMM_PATTERN)
	const hhmm = match?.[1]
	if (hhmm === undefined || !HH_MM_PATTERN.test(hhmm)) {
		return err(new UnexpectedError(`Invalid time value for ${fieldName}`, value))
	}
	return ok(hhmm)
}

export function toClinicBusinessHourSnapshot(row: ClinicBusinessHourSnapshotRow): Result<ClinicBusinessHourDbSnapshot, UnexpectedError> {
	const idResult = parseSafePositiveInt8(row.id, "clinic_business_hours.id")
	if (idResult.isErr()) {
		return err(idResult.error)
	}

	if (!Number.isInteger(row.day_of_week) || row.day_of_week < 1 || row.day_of_week > 7) {
		return err(new UnexpectedError("Invalid value for clinic_business_hours.day_of_week", row.day_of_week))
	}

	const openTime = formatPgTimeToHHmm(row.open_time, "clinic_business_hours.open_time")
	if (openTime.isErr()) {
		return err(openTime.error)
	}

	const closeTime = formatPgTimeToHHmm(row.close_time, "clinic_business_hours.close_time")
	if (closeTime.isErr()) {
		return err(closeTime.error)
	}

	return ok({
		id: idResult.value,
		dayOfWeek: row.day_of_week,
		openTime: openTime.value,
		closeTime: closeTime.value,
		isOpen: row.is_open,
	})
}

export function toClinicBusinessHourRecord(row: ClinicBusinessHourRow): Result<ClinicBusinessHourRecord, UnexpectedError> {
	const snapshot = toClinicBusinessHourSnapshot(row)
	if (snapshot.isErr()) {
		return err(snapshot.error)
	}

	return ok({
		...snapshot.value,
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
	})
}
