import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"

export type PetWeightItemRecord = {
	readonly id: number
	readonly weightKg: number
	readonly measuredAt: string
	readonly createdAt: string
}

export interface PetWeightReadRepository {
	listByPetId(ctx: RequestContext, petId: number): Promise<Result<readonly PetWeightItemRecord[] | null, RequestAbortedError | UnexpectedError>>
}
