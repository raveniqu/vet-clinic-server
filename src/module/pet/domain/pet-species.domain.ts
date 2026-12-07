import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export type PetSpeciesGroup = "CANINE" | "FELINE" | "EXOTIC"

const MAX_SPECIES_CODE_LENGTH = 30
const MAX_BREED_CODE_LENGTH = 150

export type RegisterNewPetSpeciesInput = {
	readonly code: string
}

export class PetSpecies {
	readonly id: number | null
	readonly code: string
	readonly group: PetSpeciesGroup
	readonly isCustom: boolean

	private constructor(props: { readonly id: number | null; readonly code: string; readonly group: PetSpeciesGroup; readonly isCustom: boolean }) {
		this.id = props.id
		this.code = props.code
		this.group = props.group
		this.isCustom = props.isCustom
	}

	static registerNew(input: RegisterNewPetSpeciesInput): Result<PetSpecies, DomainValidationError> {
		const trimmed = input.code.trim()
		if (trimmed.length === 0) {
			return err(new DomainValidationError("species_code must not be blank."))
		}
		if (trimmed.length > MAX_SPECIES_CODE_LENGTH) {
			return err(new DomainValidationError(`species_code must not exceed ${MAX_SPECIES_CODE_LENGTH} characters.`))
		}

		return ok(
			new PetSpecies({
				id: null,
				code: trimmed,
				group: "EXOTIC",
				isCustom: true,
			})
		)
	}
}

export type RegisterNewPetBreedInput = {
	readonly speciesId: number
	readonly code: string
}

export class PetBreed {
	readonly id: number | null
	readonly speciesId: number
	readonly code: string
	readonly isCustom: boolean

	private constructor(props: { readonly id: number | null; readonly speciesId: number; readonly code: string; readonly isCustom: boolean }) {
		this.id = props.id
		this.speciesId = props.speciesId
		this.code = props.code
		this.isCustom = props.isCustom
	}

	static registerNew(input: RegisterNewPetBreedInput): Result<PetBreed, DomainValidationError> {
		if (!Number.isSafeInteger(input.speciesId) || input.speciesId < 1) {
			return err(new DomainValidationError("species_id must be a positive integer."))
		}

		const trimmed = input.code.trim()
		if (trimmed.length === 0) {
			return err(new DomainValidationError("breed_code must not be blank."))
		}
		if (trimmed.length > MAX_BREED_CODE_LENGTH) {
			return err(new DomainValidationError(`breed_code must not exceed ${MAX_BREED_CODE_LENGTH} characters.`))
		}

		return ok(
			new PetBreed({
				id: null,
				speciesId: input.speciesId,
				code: trimmed,
				isCustom: true,
			})
		)
	}
}
