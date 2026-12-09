import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"

export type PetSex = "MALE" | "FEMALE" | "UNKNOWN"
export type PetReproductiveStatus = "NEUTERED" | "INTACT" | "UNKNOWN"
export type PetTemperament = "DOCILE" | "NERVOUS" | "AGGRESSIVE" | "NEEDS_MUZZLE"
export type PetStatus = "ACTIVE" | "INACTIVE" | "LOST" | "TRANSFERRED" | "DECEASED"
export type PetSpeciesGroup = "CANINE" | "FELINE" | "EXOTIC"
export type PetSort = "id:desc" | "id:asc"

export type PetListOwnerSummaryRecord = {
	readonly id: number
	readonly prefix: string
	readonly firstName: string
	readonly lastName: string | null
	readonly phoneNo: string
}

export type PetListItemRecord = {
	readonly id: number
	readonly petName: string
	readonly petCode: string
	readonly speciesCode: string
	readonly breedCode: string | null
	readonly dateOfBirth: string | null
	readonly isEstimatedDateOfBirth: boolean
	readonly latestWeightKg: number | null
	readonly reproductiveStatus: PetReproductiveStatus
	readonly status: PetStatus
	readonly createdAt: string
	readonly owner: PetListOwnerSummaryRecord
}

export type PetListFilter = {
	readonly page: number
	readonly limit: number
	readonly search: string | null
	readonly ownerId: number | null
	readonly sort: PetSort
}

export type PetListPageRecord = {
	readonly totalItems: number
	readonly items: readonly PetListItemRecord[]
}

export type PetStatisticsRecord = {
	readonly totalPets: number
	readonly totalDogs: number
	readonly totalCats: number
}

export type PetOwnerResidentialAddressRecord = {
	readonly id: number
	readonly addressLine: string
	readonly subdistrict: string
	readonly district: string
	readonly province: string
	readonly postalCode: string
}

export type PetDetailOwnerRecord = {
	readonly id: number
	readonly type: "INDIVIDUAL" | "JURISTIC"
	readonly prefix: string
	readonly firstName: string
	readonly lastName: string | null
	readonly ownerCode: string
	readonly phoneNo: string
	readonly lineId: string | null
	readonly email: string | null
	readonly residentialAddress: PetOwnerResidentialAddressRecord | null
}

export type PetDetailRecord = {
	readonly id: number
	readonly petName: string
	readonly petCode: string
	readonly speciesId: number
	readonly speciesCode: string
	readonly speciesGroup: PetSpeciesGroup
	readonly breedId: number | null
	readonly breedCode: string | null
	readonly sex: PetSex
	readonly dateOfBirth: string | null
	readonly isEstimatedDateOfBirth: boolean
	readonly reproductiveStatus: PetReproductiveStatus
	readonly color: string | null
	readonly temperament: PetTemperament
	readonly status: PetStatus
	readonly microchipNumber: string | null
	readonly initialAllergyHistory: string | null
	readonly initialMedicalHistory: string | null
	readonly registrationWeightKg: number | null
	readonly latestWeightKg: number | null
	readonly createdAt: string
	readonly updatedAt: string
	readonly owner: PetDetailOwnerRecord
}

export interface PetReadRepository {
	listActive(ctx: RequestContext, filter: PetListFilter): Promise<Result<PetListPageRecord, RequestAbortedError | UnexpectedError>>
	getStatistics(ctx: RequestContext): Promise<Result<PetStatisticsRecord, RequestAbortedError | UnexpectedError>>
	findActiveById(ctx: RequestContext, petId: number): Promise<Result<PetDetailRecord | null, RequestAbortedError | UnexpectedError>>
}
