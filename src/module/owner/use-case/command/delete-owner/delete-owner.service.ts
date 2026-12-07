import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type ConflictError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { OwnerUnitOfWorkRepos } from "src/module/owner/domain/owner.repo"

export type DeleteOwnerRequest = {
	readonly ownerId: number
}

export type DeleteOwnerError = ConflictError | RequestAbortedError | UnexpectedError

export interface DeleteOwnerUseCase {
	execute(ctx: RequestContext, req: DeleteOwnerRequest): Promise<Result<void, DeleteOwnerError>>
}

const logger = getLogger(["app", "owner"])

export class DeleteOwnerService implements DeleteOwnerUseCase {
	private readonly uow: UnitOfWork<OwnerUnitOfWorkRepos>

	constructor(uow: UnitOfWork<OwnerUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: DeleteOwnerRequest): Promise<Result<void, DeleteOwnerError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const txResult = await this.uow.run<boolean, ConflictError | UnexpectedError>(async (repos) => repos.owners.softDeleteActive(ctx, req.ownerId))
		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Owner {ownerId} soft-deleted", { ownerId: req.ownerId })
		}

		return ok(undefined)
	}
}
