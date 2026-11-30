import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export type OwnerConsentType = "PRIVACY_POLICY" | "MARKETING" | "APPOINTMENT" | "MEDIA" | "RESEARCH"

export type InitialOwnerConsentsInput = {
	readonly privacyPolicy: boolean
	readonly marketing: boolean
	readonly appointment: boolean
	readonly media: boolean
	readonly research: boolean
}

export type OwnerConsentState = InitialOwnerConsentsInput

export type OwnerConsentRecord = {
	readonly type: OwnerConsentType
	readonly isGranted: boolean
}

const CONSENT_TYPE_TO_KEY: Record<OwnerConsentType, keyof OwnerConsentState> = {
	PRIVACY_POLICY: "privacyPolicy",
	MARKETING: "marketing",
	APPOINTMENT: "appointment",
	MEDIA: "media",
	RESEARCH: "research",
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
				{ type: "MARKETING", isGranted: input.marketing },
				{ type: "APPOINTMENT", isGranted: input.appointment },
				{ type: "MEDIA", isGranted: input.media },
				{ type: "RESEARCH", isGranted: input.research },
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
