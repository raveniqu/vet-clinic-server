import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetSpeciesListItemRecord, PetSpeciesReadRepository } from "src/module/pet/use-case/query/pet-species-read.repo"

export type ListPetSpeciesResult = {
	readonly species: readonly PetSpeciesListItemRecord[]
}

export type ListPetSpeciesError = RequestAbortedError | UnexpectedError

export interface ListPetSpeciesUseCase {
	execute(ctx: RequestContext): Promise<Result<ListPetSpeciesResult, ListPetSpeciesError>>
}

export class ListPetSpeciesService implements ListPetSpeciesUseCase {
	private readonly readRepo: PetSpeciesReadRepository

	constructor(readRepo: PetSpeciesReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext): Promise<Result<ListPetSpeciesResult, ListPetSpeciesError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.listSpecies(ctx)
		if (result.isErr()) {
			return err(result.error)
		}

		return ok({ species: result.value })
	}
}
