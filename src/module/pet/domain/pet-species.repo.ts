import type { Result } from "neverthrow"

import type { ConflictError, NotFoundError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetBreed, PetSpecies } from "./pet-species.domain"

export interface PetSpeciesRepository {
	createSpecies(ctx: RequestContext, species: PetSpecies): Promise<Result<number, ConflictError | UnexpectedError>>
	speciesExists(ctx: RequestContext, speciesId: number): Promise<Result<boolean, UnexpectedError>>
	createBreed(ctx: RequestContext, breed: PetBreed): Promise<Result<number, ConflictError | NotFoundError | UnexpectedError>>
}
