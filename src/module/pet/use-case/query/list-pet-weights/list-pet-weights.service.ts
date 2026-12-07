import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetWeightItemRecord, PetWeightReadRepository } from "src/module/pet/use-case/query/pet-weight-read.repo"

export type ListPetWeightsRequest = {
	readonly petId: number
}

export type ListPetWeightsResult = {
	readonly weights: readonly PetWeightItemRecord[]
}

export type ListPetWeightsError = NotFoundError | RequestAbortedError | UnexpectedError

export interface ListPetWeightsUseCase {
	execute(ctx: RequestContext, req: ListPetWeightsRequest): Promise<Result<ListPetWeightsResult, ListPetWeightsError>>
}

export class ListPetWeightsService implements ListPetWeightsUseCase {
	private readonly readRepo: PetWeightReadRepository

	constructor(readRepo: PetWeightReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext, req: ListPetWeightsRequest): Promise<Result<ListPetWeightsResult, ListPetWeightsError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.listByPetId(ctx, req.petId)
		if (result.isErr()) {
			return err(result.error)
		}

		if (result.value === null) {
			return err(new NotFoundError("Pet not found."))
		}

		return ok({ weights: result.value })
	}
}
