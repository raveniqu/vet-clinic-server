import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"

export type DeletePetRequest = {
	readonly petId: number
}

export type DeletePetError = RequestAbortedError | UnexpectedError

export interface DeletePetUseCase {
	execute(ctx: RequestContext, req: DeletePetRequest): Promise<Result<void, DeletePetError>>
}

const logger = getLogger(["app", "pet"])

export class DeletePetService implements DeletePetUseCase {
	private readonly uow: UnitOfWork<PetWriteUnitOfWorkRepos>

	constructor(uow: UnitOfWork<PetWriteUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: DeletePetRequest): Promise<Result<void, DeletePetError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const txResult = await this.uow.run<boolean, UnexpectedError>(async (repos) => repos.pets.softDeleteActive(ctx, req.petId))
		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Pet {petId} soft-deleted", { petId: req.petId })
		}

		return ok(undefined)
	}
}
