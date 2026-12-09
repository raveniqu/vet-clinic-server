import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { PetSpecies } from "src/module/pet/domain/pet-species.domain"
import type { PetSpeciesRepository } from "src/module/pet/domain/pet-species.repo"

export type CreatePetSpeciesRequest = {
	readonly speciesCode: string
}

export type CreatePetSpeciesResult = {
	readonly id: number
}

export type CreatePetSpeciesError = DomainValidationError | ConflictError | RequestAbortedError | UnexpectedError

export interface CreatePetSpeciesUseCase {
	execute(ctx: RequestContext, req: CreatePetSpeciesRequest): Promise<Result<CreatePetSpeciesResult, CreatePetSpeciesError>>
}

export class CreatePetSpeciesService implements CreatePetSpeciesUseCase {
	private readonly repo: PetSpeciesRepository

	constructor(repo: PetSpeciesRepository) {
		this.repo = repo
	}

	async execute(ctx: RequestContext, req: CreatePetSpeciesRequest): Promise<Result<CreatePetSpeciesResult, CreatePetSpeciesError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const speciesResult = PetSpecies.registerNew({ code: req.speciesCode })
		if (speciesResult.isErr()) {
			return err(speciesResult.error)
		}

		const createdResult = await this.repo.createSpecies(ctx, speciesResult.value)
		if (createdResult.isErr()) {
			return err(createdResult.error)
		}

		return ok({ id: createdResult.value })
	}
}
