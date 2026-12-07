import { type Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"

const POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/
const NON_NEGATIVE_INT_PATTERN = /^(?:0|[1-9][0-9]*)$/

function parseSafeInt8(raw: string | number | bigint, fieldName: string, pattern: RegExp, min: number): Result<number, UnexpectedError> {
	const text = typeof raw === "string" ? raw : String(raw)
	if (!pattern.test(text)) {
		return err(new UnexpectedError(`Unsafe or invalid int8 value for ${fieldName}`, raw))
	}

	const parsed = Number(text)
	if (!Number.isSafeInteger(parsed) || parsed < min || String(parsed) !== text) {
		return err(new UnexpectedError(`Unsafe or invalid int8 value for ${fieldName}`, raw))
	}

	return ok(parsed)
}

export function parseSafePositiveInt8(raw: string | number | bigint, fieldName: string): Result<number, UnexpectedError> {
	return parseSafeInt8(raw, fieldName, POSITIVE_INT_PATTERN, 1)
}

export function parseSafeNonNegativeInt8(raw: string | number | bigint, fieldName: string): Result<number, UnexpectedError> {
	return parseSafeInt8(raw, fieldName, NON_NEGATIVE_INT_PATTERN, 0)
}
