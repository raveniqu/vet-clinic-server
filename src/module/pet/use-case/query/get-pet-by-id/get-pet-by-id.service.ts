import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetDetailRecord, PetReadRepository } from "src/module/pet/use-case/query/pet-read.repo"

export type GetPetByIdRequest = {
	readonly petId: number
}

export type GetPetByIdResult = PetDetailRecord

export type GetPetByIdError = NotFoundError | RequestAbortedError | UnexpectedError

export interface GetPetByIdUseCase {
	execute(ctx: RequestContext, req: GetPetByIdRequest): Promise<Result<GetPetByIdResult, GetPetByIdError>>
}

export class GetPetByIdService implements GetPetByIdUseCase {
	private readonly petReadRepo: PetReadRepository

	constructor(petReadRepo: PetReadRepository) {
		this.petReadRepo = petReadRepo
	}

	async execute(ctx: RequestContext, req: GetPetByIdRequest): Promise<Result<GetPetByIdResult, GetPetByIdError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const recordResult = await this.petReadRepo.findActiveById(ctx, req.petId)
		if (recordResult.isErr()) {
			return err(recordResult.error)
		}

		if (recordResult.value === null) {
			return err(new NotFoundError("Pet not found."))
		}

		return ok(recordResult.value)
	}
}
