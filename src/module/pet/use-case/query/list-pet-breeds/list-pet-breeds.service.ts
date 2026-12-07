import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetBreedListItemRecord, PetSpeciesReadRepository } from "src/module/pet/use-case/query/pet-species-read.repo"

export type ListPetBreedsRequest = {
	readonly speciesId: number
}

export type ListPetBreedsResult = {
	readonly breeds: readonly PetBreedListItemRecord[]
}

export type ListPetBreedsError = NotFoundError | RequestAbortedError | UnexpectedError

export interface ListPetBreedsUseCase {
	execute(ctx: RequestContext, req: ListPetBreedsRequest): Promise<Result<ListPetBreedsResult, ListPetBreedsError>>
}

export class ListPetBreedsService implements ListPetBreedsUseCase {
	private readonly readRepo: PetSpeciesReadRepository

	constructor(readRepo: PetSpeciesReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext, req: ListPetBreedsRequest): Promise<Result<ListPetBreedsResult, ListPetBreedsError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.listBreedsBySpeciesId(ctx, req.speciesId)
		if (result.isErr()) {
			return err(result.error)
		}

		if (result.value === null) {
			return err(new NotFoundError("Pet species not found."))
		}

		return ok({ breeds: result.value })
	}
}
