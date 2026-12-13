import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export type OwnerConsentType = "PRIVACY_POLICY" | "APPOINTMENT"

export type InitialOwnerConsentsInput = {
	readonly privacyPolicy: boolean
	readonly appointment: boolean
}

export type OwnerConsentState = {
	readonly privacyPolicy: boolean | null
	readonly appointment: boolean | null
}

export type OwnerConsentRecord = {
	readonly type: OwnerConsentType
	readonly isGranted: boolean
}

const CONSENT_TYPE_TO_KEY: Record<OwnerConsentType, keyof OwnerConsentState> = {
	PRIVACY_POLICY: "privacyPolicy",
	APPOINTMENT: "appointment",
}

export class OwnerConsents {
	private readonly records: readonly OwnerConsentRecord[]

	private constructor(records: readonly OwnerConsentRecord[]) {
		this.records = records
	}

	static createInitial(input: InitialOwnerConsentsInput): Result<OwnerConsents, DomainValidationError> {
		if (!input.privacyPolicy) {
			return err(new DomainValidationError("Privacy policy consent must be granted."))
		}

		return ok(
			new OwnerConsents([
				{ type: "PRIVACY_POLICY", isGranted: true },
				{ type: "APPOINTMENT", isGranted: input.appointment },
			])
		)
	}

	toRecords(): readonly OwnerConsentRecord[] {
		return this.records
	}

	diffFrom(existing: OwnerConsentState): readonly OwnerConsentRecord[] {
		return this.records.filter((record) => record.isGranted !== existing[CONSENT_TYPE_TO_KEY[record.type]])
	}
}
