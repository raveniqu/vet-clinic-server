import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export type EmergencyOwnerPrefix = "MR" | "MRS" | "MS"

export type EmergencyRegistrationInput = {
	readonly prefix: EmergencyOwnerPrefix
	readonly firstName: string
	readonly phoneNo: string
	readonly petName: string
	readonly petSpeciesId: number
}

const VALID_PREFIXES = new Set<string>(["MR", "MRS", "MS"])

function validateRequiredText(raw: string, fieldLabel: string, maxLength: number): Result<string, DomainValidationError> {
	const trimmed = raw.trim()
	if (trimmed.length === 0) {
		return err(new DomainValidationError(`${fieldLabel} must not be blank.`))
	}
	if (trimmed.length > maxLength) {
		return err(new DomainValidationError(`${fieldLabel} must not exceed ${maxLength} characters.`))
	}
	return ok(trimmed)
}

export class EmergencyRegistration {
	readonly ownerType = "INDIVIDUAL" as const
	readonly acquisitionChannel = "WALK_IN" as const
	readonly petSex = "UNKNOWN" as const
	readonly petReproductiveStatus = "UNKNOWN" as const
	readonly petTemperament = "DOCILE" as const
	readonly petStatus = "ACTIVE" as const
	readonly isEstimatedDateOfBirth = false as const
	readonly prefix: EmergencyOwnerPrefix
	readonly firstName: string
	readonly phoneNo: string
	readonly petName: string
	readonly petSpeciesId: number

	private constructor(props: EmergencyRegistrationInput) {
		this.prefix = props.prefix
		this.firstName = props.firstName
		this.phoneNo = props.phoneNo
		this.petName = props.petName
		this.petSpeciesId = props.petSpeciesId
	}

	static registerNew(input: EmergencyRegistrationInput): Result<EmergencyRegistration, DomainValidationError> {
		if (!VALID_PREFIXES.has(input.prefix)) {
			return err(new DomainValidationError("prefix must be MR, MRS, or MS."))
		}

		const firstNameResult = validateRequiredText(input.firstName, "first_name", 255)
		if (firstNameResult.isErr()) {
			return err(firstNameResult.error)
		}

		const phoneNoResult = validateRequiredText(input.phoneNo, "phone_no", 30)
		if (phoneNoResult.isErr()) {
			return err(phoneNoResult.error)
		}

		const petNameResult = validateRequiredText(input.petName, "pet_name", 150)
		if (petNameResult.isErr()) {
			return err(petNameResult.error)
		}

		if (!Number.isSafeInteger(input.petSpeciesId) || input.petSpeciesId < 1) {
			return err(new DomainValidationError("pet_species_id must be a positive integer."))
		}

		return ok(
			new EmergencyRegistration({
				prefix: input.prefix,
				firstName: firstNameResult.value,
				phoneNo: phoneNoResult.value,
				petName: petNameResult.value,
				petSpeciesId: input.petSpeciesId,
			})
		)
	}
}
