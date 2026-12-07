import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export type PetSex = "MALE" | "FEMALE" | "UNKNOWN"
export type PetReproductiveStatus = "NEUTERED" | "INTACT" | "UNKNOWN"
export type PetTemperament = "DOCILE" | "NERVOUS" | "AGGRESSIVE" | "NEEDS_MUZZLE"
export type PetStatus = "ACTIVE" | "INACTIVE" | "LOST" | "TRANSFERRED" | "DECEASED"

export type RegisterPetInput = {
	readonly ownerId: number
	readonly name: string
	readonly speciesId: number
	readonly breedId: number | null
	readonly sex: PetSex
	readonly reproductiveStatus: PetReproductiveStatus
	readonly dateOfBirth: string | null
	readonly isEstimatedDateOfBirth: boolean
	readonly color: string | null
	readonly temperament: PetTemperament
	readonly initialAllergyHistory: string | null
	readonly initialMedicalHistory: string | null
	readonly microchipNumber: string | null
	readonly registrationWeightKg: number | null
}

export type UpdatePetProfileInput = {
	readonly ownerId: number
	readonly name: string
	readonly speciesId: number
	readonly breedId: number | null
	readonly sex: PetSex
	readonly reproductiveStatus: PetReproductiveStatus
	readonly dateOfBirth: string | null
	readonly isEstimatedDateOfBirth: boolean
	readonly color: string | null
	readonly temperament: PetTemperament
	readonly microchipNumber: string | null
}

export type ValidatedPetProfile = {
	readonly ownerId: number
	readonly name: string
	readonly speciesId: number
	readonly breedId: number | null
	readonly sex: PetSex
	readonly reproductiveStatus: PetReproductiveStatus
	readonly dateOfBirth: string | null
	readonly isEstimatedDateOfBirth: boolean
	readonly color: string | null
	readonly temperament: PetTemperament
	readonly microchipNumber: string | null
}

export type PetDbSnapshot = {
	readonly id: number
	readonly code: string
	readonly ownerId: number
	readonly name: string
	readonly speciesId: number
	readonly breedId: number | null
	readonly sex: PetSex
	readonly reproductiveStatus: PetReproductiveStatus
	readonly dateOfBirth: string | null
	readonly isEstimatedDateOfBirth: boolean
	readonly color: string | null
	readonly temperament: PetTemperament
	readonly initialAllergyHistory: string | null
	readonly initialMedicalHistory: string | null
	readonly microchipNumber: string | null
	readonly status: PetStatus
}

export type PetColumnChanges = {
	readonly ownerId?: number
	readonly name?: string
	readonly speciesId?: number
	readonly breedId?: number | null
	readonly sex?: PetSex
	readonly reproductiveStatus?: PetReproductiveStatus
	readonly dateOfBirth?: string | null
	readonly isEstimatedDateOfBirth?: boolean
	readonly color?: string | null
	readonly temperament?: PetTemperament
	readonly microchipNumber?: string | null
}

export type PetUpdatePlan = {
	readonly hasChanges: boolean
	readonly columns: PetColumnChanges
}

export type PetStatusUpdatePlan = {
	readonly hasChanges: boolean
	readonly status: PetStatus
}

export type PetValidationContext = {
	readonly todayBangkokIso: string
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const MAX_WEIGHT_KG = 9999.999

function normalizeNullableString(value: string | null): string | null {
	if (value === null) {
		return null
	}
	const trimmed = value.trim()
	return trimmed.length === 0 ? null : trimmed
}

function validateDateOfBirth(dateOfBirth: string | null, todayBangkokIso: string): Result<string | null, DomainValidationError> {
	const normalized = normalizeNullableString(dateOfBirth)
	if (normalized === null) {
		return ok(null)
	}

	const match = ISO_DATE_PATTERN.exec(normalized)
	if (match === null) {
		return err(new DomainValidationError("date_of_birth must be a valid ISO 8601 date (YYYY-MM-DD)."))
	}

	const year = Number(match[1])
	const month = Number(match[2])
	const day = Number(match[3])
	if (month < 1 || month > 12 || day < 1 || day > 31) {
		return err(new DomainValidationError("date_of_birth must be a valid calendar date."))
	}

	const calendarDate = new Date(Date.UTC(year, month - 1, day))
	if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) {
		return err(new DomainValidationError("date_of_birth must be a valid calendar date."))
	}

	if (normalized > todayBangkokIso) {
		return err(new DomainValidationError("date_of_birth cannot be in the future."))
	}

	return ok(normalized)
}

function validateRegistrationWeightKg(weightKg: number | null): Result<number | null, DomainValidationError> {
	if (weightKg === null) {
		return ok(null)
	}
	if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_WEIGHT_KG) {
		return err(new DomainValidationError("registration_weight_kg must be greater than 0 and at most 9999.999."))
	}
	if (Number(weightKg.toFixed(3)) !== weightKg) {
		return err(new DomainValidationError("registration_weight_kg must have at most 3 decimal places."))
	}
	return ok(weightKg)
}

function validateProfileFields(input: UpdatePetProfileInput, ctx: PetValidationContext): Result<ValidatedPetProfile, DomainValidationError> {
	const name = input.name.trim()
	if (name.length === 0) {
		return err(new DomainValidationError("name must not be blank."))
	}

	const dobResult = validateDateOfBirth(input.dateOfBirth, ctx.todayBangkokIso)
	if (dobResult.isErr()) {
		return err(dobResult.error)
	}

	if (dobResult.value === null && input.isEstimatedDateOfBirth) {
		return err(new DomainValidationError("is_estimated_date_of_birth must be false when date_of_birth is null."))
	}

	return ok({
		ownerId: input.ownerId,
		name: name,
		speciesId: input.speciesId,
		breedId: input.breedId,
		sex: input.sex,
		reproductiveStatus: input.reproductiveStatus,
		dateOfBirth: dobResult.value,
		isEstimatedDateOfBirth: input.isEstimatedDateOfBirth,
		color: normalizeNullableString(input.color),
		temperament: input.temperament,
		microchipNumber: normalizeNullableString(input.microchipNumber),
	})
}

export class Pet {
	readonly id: number | null
	readonly code: string | null
	readonly ownerId: number
	readonly name: string
	readonly speciesId: number
	readonly breedId: number | null
	readonly sex: PetSex
	readonly reproductiveStatus: PetReproductiveStatus
	readonly dateOfBirth: string | null
	readonly isEstimatedDateOfBirth: boolean
	readonly color: string | null
	readonly temperament: PetTemperament
	readonly initialAllergyHistory: string | null
	readonly initialMedicalHistory: string | null
	readonly microchipNumber: string | null
	readonly status: PetStatus
	readonly registrationWeightKg: number | null

	private constructor(props: {
		readonly id: number | null
		readonly code: string | null
		readonly ownerId: number
		readonly name: string
		readonly speciesId: number
		readonly breedId: number | null
		readonly sex: PetSex
		readonly reproductiveStatus: PetReproductiveStatus
		readonly dateOfBirth: string | null
		readonly isEstimatedDateOfBirth: boolean
		readonly color: string | null
		readonly temperament: PetTemperament
		readonly initialAllergyHistory: string | null
		readonly initialMedicalHistory: string | null
		readonly microchipNumber: string | null
		readonly status: PetStatus
		readonly registrationWeightKg: number | null
	}) {
		this.id = props.id
		this.code = props.code
		this.ownerId = props.ownerId
		this.name = props.name
		this.speciesId = props.speciesId
		this.breedId = props.breedId
		this.sex = props.sex
		this.reproductiveStatus = props.reproductiveStatus
		this.dateOfBirth = props.dateOfBirth
		this.isEstimatedDateOfBirth = props.isEstimatedDateOfBirth
		this.color = props.color
		this.temperament = props.temperament
		this.initialAllergyHistory = props.initialAllergyHistory
		this.initialMedicalHistory = props.initialMedicalHistory
		this.microchipNumber = props.microchipNumber
		this.status = props.status
		this.registrationWeightKg = props.registrationWeightKg
	}

	static registerNew(input: RegisterPetInput, ctx: PetValidationContext): Result<Pet, DomainValidationError> {
		const profileResult = validateProfileFields(input, ctx)
		if (profileResult.isErr()) {
			return err(profileResult.error)
		}

		const weightResult = validateRegistrationWeightKg(input.registrationWeightKg)
		if (weightResult.isErr()) {
			return err(weightResult.error)
		}

		return ok(
			new Pet({
				id: null,
				code: null,
				ownerId: profileResult.value.ownerId,
				name: profileResult.value.name,
				speciesId: profileResult.value.speciesId,
				breedId: profileResult.value.breedId,
				sex: profileResult.value.sex,
				reproductiveStatus: profileResult.value.reproductiveStatus,
				dateOfBirth: profileResult.value.dateOfBirth,
				isEstimatedDateOfBirth: profileResult.value.isEstimatedDateOfBirth,
				color: profileResult.value.color,
				temperament: profileResult.value.temperament,
				initialAllergyHistory: normalizeNullableString(input.initialAllergyHistory),
				initialMedicalHistory: normalizeNullableString(input.initialMedicalHistory),
				microchipNumber: profileResult.value.microchipNumber,
				status: "ACTIVE",
				registrationWeightKg: weightResult.value,
			})
		)
	}

	static validateProfileUpdateInput(input: UpdatePetProfileInput, ctx: PetValidationContext): Result<ValidatedPetProfile, DomainValidationError> {
		return validateProfileFields(input, ctx)
	}

	static fromPetDb(snapshot: PetDbSnapshot): Pet {
		return new Pet({
			id: snapshot.id,
			code: snapshot.code,
			ownerId: snapshot.ownerId,
			name: snapshot.name,
			speciesId: snapshot.speciesId,
			breedId: snapshot.breedId,
			sex: snapshot.sex,
			reproductiveStatus: snapshot.reproductiveStatus,
			dateOfBirth: snapshot.dateOfBirth,
			isEstimatedDateOfBirth: snapshot.isEstimatedDateOfBirth,
			color: snapshot.color,
			temperament: snapshot.temperament,
			initialAllergyHistory: snapshot.initialAllergyHistory,
			initialMedicalHistory: snapshot.initialMedicalHistory,
			microchipNumber: snapshot.microchipNumber,
			status: snapshot.status,
			registrationWeightKg: null,
		})
	}

	planProfileUpdate(validated: ValidatedPetProfile): PetUpdatePlan {
		const columns: {
			ownerId?: number
			name?: string
			speciesId?: number
			breedId?: number | null
			sex?: PetSex
			reproductiveStatus?: PetReproductiveStatus
			dateOfBirth?: string | null
			isEstimatedDateOfBirth?: boolean
			color?: string | null
			temperament?: PetTemperament
			microchipNumber?: string | null
		} = {}

		if (validated.ownerId !== this.ownerId) {
			columns.ownerId = validated.ownerId
		}
		if (validated.name !== this.name) {
			columns.name = validated.name
		}
		if (validated.speciesId !== this.speciesId) {
			columns.speciesId = validated.speciesId
		}
		if (validated.breedId !== this.breedId) {
			columns.breedId = validated.breedId
		}
		if (validated.sex !== this.sex) {
			columns.sex = validated.sex
		}
		if (validated.reproductiveStatus !== this.reproductiveStatus) {
			columns.reproductiveStatus = validated.reproductiveStatus
		}
		if (validated.dateOfBirth !== this.dateOfBirth) {
			columns.dateOfBirth = validated.dateOfBirth
		}
		if (validated.isEstimatedDateOfBirth !== this.isEstimatedDateOfBirth) {
			columns.isEstimatedDateOfBirth = validated.isEstimatedDateOfBirth
		}
		if (validated.color !== this.color) {
			columns.color = validated.color
		}
		if (validated.temperament !== this.temperament) {
			columns.temperament = validated.temperament
		}
		if (validated.microchipNumber !== this.microchipNumber) {
			columns.microchipNumber = validated.microchipNumber
		}

		return {
			hasChanges: Object.keys(columns).length > 0,
			columns: columns,
		}
	}

	planStatusUpdate(newStatus: PetStatus): PetStatusUpdatePlan {
		return {
			hasChanges: this.status !== newStatus,
			status: newStatus,
		}
	}
}
