import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { PetWeight } from "src/module/pet/domain/pet-weight.domain"
import type { PetWeightRepository } from "src/module/pet/domain/pet-weight.repo"

const logger = getLogger(["app", "pet"])

export type RecordPetWeightRepos = {
	readonly petWeights: PetWeightRepository
}

export type RecordPetWeightRequest = {
	readonly petId: number
	readonly weightKg: number
	readonly measuredAt?: string | null
}

export type RecordPetWeightResult = {
	readonly id: number
}

export type RecordPetWeightError = DomainValidationError | NotFoundError | RequestAbortedError | UnexpectedError

export interface RecordPetWeightUseCase {
	execute(ctx: RequestContext, req: RecordPetWeightRequest): Promise<Result<RecordPetWeightResult, RecordPetWeightError>>
}

export class RecordPetWeightService implements RecordPetWeightUseCase {
	private readonly uow: UnitOfWork<RecordPetWeightRepos>
	private readonly clock: Clock

	constructor(uow: UnitOfWork<RecordPetWeightRepos>, clock: Clock) {
		this.uow = uow
		this.clock = clock
	}

	async execute(ctx: RequestContext, req: RecordPetWeightRequest): Promise<Result<RecordPetWeightResult, RecordPetWeightError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const weightResult = PetWeight.recordNew(
			{
				petId: req.petId,
				weightKg: req.weightKg,
				measuredAt: req.measuredAt,
			},
			this.clock.now()
		)
		if (weightResult.isErr()) {
			return err(weightResult.error)
		}

		const weight = weightResult.value
		const txResult = await this.uow.run<RecordPetWeightResult, NotFoundError | UnexpectedError>(async (repos) => {
			const lockResult = await repos.petWeights.lockActivePetForKeyShare(ctx, weight.petId)
			if (lockResult.isErr()) {
				return err(lockResult.error)
			}
			if (!lockResult.value) {
				return err(new NotFoundError("Pet not found."))
			}

			const insertResult = await repos.petWeights.insert(ctx, weight)
			if (insertResult.isErr()) {
				return err(insertResult.error)
			}

			return ok({ id: insertResult.value })
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Pet weight {weightId} recorded for pet {petId}", {
			weightId: txResult.value.id,
			petId: req.petId,
		})

		return ok(txResult.value)
	}
}
