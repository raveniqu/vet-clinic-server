import type { Result } from "neverthrow"

import type { ConflictError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { RunningNumberSequenceRepository } from "src/core/running-number-sequence.repo"
import type { Pet, PetDbSnapshot, PetStatus, PetUpdatePlan } from "./pet.domain"

export type SpeciesAndBreedCheck = {
	readonly speciesExists: boolean
	readonly breedMatchesSpecies: boolean
}

export interface PetRepository {
	lockActiveOwnerForKeyShare(ctx: RequestContext, ownerId: number): Promise<Result<boolean, UnexpectedError>>
	verifySpeciesAndBreed(ctx: RequestContext, speciesId: number, breedId: number | null): Promise<Result<SpeciesAndBreedCheck, UnexpectedError>>
	create(ctx: RequestContext, pet: Pet, petCode: string): Promise<Result<number, ConflictError | UnexpectedError>>
	findActiveForUpdate(ctx: RequestContext, petId: number): Promise<Result<PetDbSnapshot | null, UnexpectedError>>
	applyProfileUpdate(ctx: RequestContext, petId: number, plan: PetUpdatePlan): Promise<Result<void, ConflictError | UnexpectedError>>
	applyStatusUpdate(ctx: RequestContext, petId: number, status: PetStatus): Promise<Result<void, UnexpectedError>>
	softDeleteActive(ctx: RequestContext, petId: number): Promise<Result<boolean, UnexpectedError>>
}

export type PetWriteUnitOfWorkRepos = {
	readonly pets: PetRepository
	readonly sequences: RunningNumberSequenceRepository
}
