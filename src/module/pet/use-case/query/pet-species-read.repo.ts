import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"

export type PetSpeciesListItemRecord = {
	readonly id: number
	readonly code: string
	readonly createdAt: Date
}

export type PetBreedListItemRecord = {
	readonly id: number
	readonly code: string
	readonly createdAt: Date
}

export interface PetSpeciesReadRepository {
	listSpecies(ctx: RequestContext): Promise<Result<readonly PetSpeciesListItemRecord[], RequestAbortedError | UnexpectedError>>
	listBreedsBySpeciesId(ctx: RequestContext, speciesId: number): Promise<Result<readonly PetBreedListItemRecord[] | null, RequestAbortedError | UnexpectedError>>
}
