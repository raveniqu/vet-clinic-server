import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetReadRepository, PetStatisticsRecord } from "src/module/pet/use-case/query/pet-read.repo"

export type GetPetStatisticsResult = PetStatisticsRecord

export type GetPetStatisticsError = RequestAbortedError | UnexpectedError

export interface GetPetStatisticsUseCase {
	execute(ctx: RequestContext): Promise<Result<GetPetStatisticsResult, GetPetStatisticsError>>
}

export class GetPetStatisticsService implements GetPetStatisticsUseCase {
	private readonly petReadRepo: PetReadRepository

	constructor(petReadRepo: PetReadRepository) {
		this.petReadRepo = petReadRepo
	}

	async execute(ctx: RequestContext): Promise<Result<GetPetStatisticsResult, GetPetStatisticsError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const statsResult = await this.petReadRepo.getStatistics(ctx)
		if (statsResult.isErr()) {
			return err(statsResult.error)
		}

		return ok(statsResult.value)
	}
}
