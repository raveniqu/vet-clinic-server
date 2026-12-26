import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { ServicePrice, type UpdateServicePriceInput, validateUpdateServicePrice } from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-price.repo"

export type UpdateServicePriceRequest = {
	readonly id: number
} & UpdateServicePriceInput

export type UpdateServicePriceError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface UpdateServicePriceUseCase {
	execute(ctx: RequestContext, req: UpdateServicePriceRequest): Promise<Result<void, UpdateServicePriceError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class UpdateServicePriceService implements UpdateServicePriceUseCase {
	private readonly uow: UnitOfWork<ServicePriceUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ServicePriceUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: UpdateServicePriceRequest): Promise<Result<void, UpdateServicePriceError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = validateUpdateServicePrice(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<boolean, UpdateServicePriceError>(async (repos) => {
			const existingResult = await repos.servicePrices.findByIdForUpdate(ctx, req.id)
			if (existingResult.isErr()) {
				return err(existingResult.error)
			}
			if (existingResult.value === null) {
				return err(new NotFoundError("Service price not found."))
			}

			const price = ServicePrice.fromServicePriceDb(existingResult.value)
			const planResult = price.planDraftUpdate(validated.value)
			if (planResult.isErr()) {
				return err(planResult.error)
			}
			if (!planResult.value.hasChanges) {
				return ok(false)
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const applyResult = await repos.servicePrices.applyDraftUpdate(ctx, req.id, planResult.value.changes)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Service price {priceId} updated", { priceId: req.id })
		}

		return ok(undefined)
	}
}
