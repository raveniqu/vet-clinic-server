import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { Owner } from "src/module/owner/domain/owner.domain"
import type { OwnerUnitOfWorkRepos } from "src/module/owner/domain/owner.repo"
import type { TaxIdCipher } from "src/module/owner/domain/tax-id-cipher"
import {
	type Clock,
	type RegisterIndividualOwnerRequest,
	type RegisterJuristicOwnerRequest,
	toBangkokDateParts,
} from "src/module/owner/use-case/command/register-owner/register-owner.service"

export type UpdateIndividualOwnerRequest = RegisterIndividualOwnerRequest & {
	readonly ownerId: number
}

export type UpdateJuristicOwnerRequest = RegisterJuristicOwnerRequest & {
	readonly ownerId: number
}

export type UpdateOwnerRequest = UpdateIndividualOwnerRequest | UpdateJuristicOwnerRequest

export type UpdateOwnerError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface UpdateOwnerUseCase {
	execute(ctx: RequestContext, req: UpdateOwnerRequest): Promise<Result<void, UpdateOwnerError>>
}

const logger = getLogger(["app", "owner"])

export class UpdateOwnerService implements UpdateOwnerUseCase {
	private readonly uow: UnitOfWork<OwnerUnitOfWorkRepos>
	private readonly clock: Clock
	private readonly taxIdCipher: TaxIdCipher

	constructor(uow: UnitOfWork<OwnerUnitOfWorkRepos>, clock: Clock, taxIdCipher: TaxIdCipher) {
		this.uow = uow
		this.clock = clock
		this.taxIdCipher = taxIdCipher
	}

	async execute(ctx: RequestContext, req: UpdateOwnerRequest): Promise<Result<void, UpdateOwnerError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const dateParts = toBangkokDateParts(this.clock.now())
		const validated = Owner.validateUpdate(req, dateParts.isoDate)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<boolean, DomainValidationError | NotFoundError | ConflictError | UnexpectedError>(async (repos) => {
			const existing = await repos.owners.findActiveForUpdate(ctx, req.ownerId)
			if (existing.isErr()) {
				return err(existing.error)
			}
			if (existing.value === null) {
				return err(new NotFoundError("Owner not found."))
			}

			const planResult = Owner.fromOwnerDb(existing.value).planUpdate(validated.value, this.taxIdCipher)
			if (planResult.isErr()) {
				return err(planResult.error)
			}
			if (!planResult.value.hasChanges) {
				return ok(false)
			}

			const applyResult = await repos.owners.applyUpdate(ctx, req.ownerId, planResult.value)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Owner {ownerId} updated", { ownerId: req.ownerId })
		}

		return ok(undefined)
	}
}
