import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { Pet, type PetStatus } from "src/module/pet/domain/pet.domain"
import type { PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"

export type UpdatePetStatusRequest = {
	readonly petId: number
	readonly status: PetStatus
}

export type UpdatePetStatusError = NotFoundError | RequestAbortedError | UnexpectedError

export interface UpdatePetStatusUseCase {
	execute(ctx: RequestContext, req: UpdatePetStatusRequest): Promise<Result<void, UpdatePetStatusError>>
}

const logger = getLogger(["app", "pet"])

export class UpdatePetStatusService implements UpdatePetStatusUseCase {
	private readonly uow: UnitOfWork<PetWriteUnitOfWorkRepos>

	constructor(uow: UnitOfWork<PetWriteUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: UpdatePetStatusRequest): Promise<Result<void, UpdatePetStatusError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const txResult = await this.uow.run<boolean, NotFoundError | UnexpectedError>(async (repos) => {
			const snapshotResult = await repos.pets.findActiveForUpdate(ctx, req.petId)
			if (snapshotResult.isErr()) {
				return err(snapshotResult.error)
			}
			if (snapshotResult.value === null) {
				return err(new NotFoundError("Pet not found."))
			}

			const pet = Pet.fromPetDb(snapshotResult.value)
			const plan = pet.planStatusUpdate(req.status)
			if (!plan.hasChanges) {
				return ok(false)
			}

			const applyResult = await repos.pets.applyStatusUpdate(ctx, req.petId, plan.status)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Pet {petId} status updated to {status}", { petId: req.petId, status: req.status })
		}

		return ok(undefined)
	}
}
