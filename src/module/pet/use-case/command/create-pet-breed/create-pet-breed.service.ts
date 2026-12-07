import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { PetBreed } from "src/module/pet/domain/pet-species.domain"
import type { PetSpeciesRepository } from "src/module/pet/domain/pet-species.repo"

export type CreatePetBreedRequest = {
	readonly speciesId: number
	readonly breedCode: string
}

export type CreatePetBreedResult = {
	readonly id: number
}

export type CreatePetBreedError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface CreatePetBreedUseCase {
	execute(ctx: RequestContext, req: CreatePetBreedRequest): Promise<Result<CreatePetBreedResult, CreatePetBreedError>>
}

export class CreatePetBreedService implements CreatePetBreedUseCase {
	private readonly repo: PetSpeciesRepository

	constructor(repo: PetSpeciesRepository) {
		this.repo = repo
	}

	async execute(ctx: RequestContext, req: CreatePetBreedRequest): Promise<Result<CreatePetBreedResult, CreatePetBreedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const breedResult = PetBreed.registerNew({ speciesId: req.speciesId, code: req.breedCode })
		if (breedResult.isErr()) {
			return err(breedResult.error)
		}

		const existsResult = await this.repo.speciesExists(ctx, req.speciesId)
		if (existsResult.isErr()) {
			return err(existsResult.error)
		}
		if (!existsResult.value) {
			return err(new NotFoundError("Pet species not found."))
		}

		const createdResult = await this.repo.createBreed(ctx, breedResult.value)
		if (createdResult.isErr()) {
			return err(createdResult.error)
		}

		return ok({ id: createdResult.value })
	}
}
