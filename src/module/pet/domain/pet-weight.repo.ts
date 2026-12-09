import type { Result } from "neverthrow"

import type { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetWeight } from "./pet-weight.domain"

export interface PetWeightRepository {
	lockActivePetForKeyShare(ctx: RequestContext, petId: number): Promise<Result<boolean, UnexpectedError>>
	insert(ctx: RequestContext, weight: PetWeight): Promise<Result<number, UnexpectedError>>
}
