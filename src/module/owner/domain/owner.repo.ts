import type { Result } from "neverthrow"

import type { ConflictError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { Owner, OwnerDbSnapshot, OwnerUpdatePlan } from "./owner.domain"

export interface OwnerRepository {
	create(ctx: RequestContext, owner: Owner, ownerCode: string): Promise<Result<number, ConflictError | UnexpectedError>>
	softDeleteActive(ctx: RequestContext, ownerId: number): Promise<Result<boolean, UnexpectedError>>
	findActiveForUpdate(ctx: RequestContext, ownerId: number): Promise<Result<OwnerDbSnapshot | null, UnexpectedError>>
	applyUpdate(ctx: RequestContext, ownerId: number, plan: OwnerUpdatePlan): Promise<Result<void, ConflictError | UnexpectedError>>
}

export interface RunningNumberSequenceRepository {
	nextNumber(ctx: RequestContext, prefix: string, sequenceDate: string): Promise<Result<number, UnexpectedError>>
}

export type OwnerUnitOfWorkRepos = {
	readonly owners: OwnerRepository
	readonly sequences: RunningNumberSequenceRepository
}
