import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import {
	DEFAULT_AUTO_CLOSE_ACTIVE_OVERLAP,
	ServicePrice,
	type ServicePriceDbSnapshot,
	type ServicePriceTransitionTargetStatus,
} from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-price.repo"

export type TransitionServicePriceStatusRequest = {
	readonly id: number
	readonly status: ServicePriceTransitionTargetStatus
	readonly autoCloseActiveOverlap?: boolean
}

export type TransitionServicePriceStatusError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface TransitionServicePriceStatusUseCase {
	execute(ctx: RequestContext, req: TransitionServicePriceStatusRequest): Promise<Result<void, TransitionServicePriceStatusError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class TransitionServicePriceStatusService implements TransitionServicePriceStatusUseCase {
	private readonly uow: UnitOfWork<ServicePriceUnitOfWorkRepos>
	private readonly clock: Clock

	constructor(uow: UnitOfWork<ServicePriceUnitOfWorkRepos>, clock: Clock) {
		this.uow = uow
		this.clock = clock
	}

	async execute(ctx: RequestContext, req: TransitionServicePriceStatusRequest): Promise<Result<void, TransitionServicePriceStatusError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const autoCloseActiveOverlap = req.autoCloseActiveOverlap ?? DEFAULT_AUTO_CLOSE_ACTIVE_OVERLAP

		const txResult = await this.uow.run<boolean, TransitionServicePriceStatusError>(async (repos) => {
			// Lock order matches POST (parent catalog -> child price) to prevent deadlocks.
			const catalogIdResult = await repos.servicePrices.findCatalogIdById(ctx, req.id)
			if (catalogIdResult.isErr()) {
				return err(catalogIdResult.error)
			}
			if (catalogIdResult.value === null) {
				return err(new NotFoundError("Service price not found."))
			}

			const catalogResult = await repos.serviceCatalogs.findByIdForUpdate(ctx, catalogIdResult.value)
			if (catalogResult.isErr()) {
				return err(catalogResult.error)
			}
			if (catalogResult.value === null) {
				return err(new NotFoundError("Service catalog not found."))
			}

			const existingResult = await repos.servicePrices.findByIdForUpdate(ctx, req.id)
			if (existingResult.isErr()) {
				return err(existingResult.error)
			}
			if (existingResult.value === null) {
				return err(new NotFoundError("Service price not found."))
			}
			if (existingResult.value.serviceCatalogId !== catalogIdResult.value) {
				return err(new UnexpectedError("Service price changed parent catalog during status transition.", null))
			}

			const existing = ServicePrice.fromServicePriceDb(existingResult.value)
			if (existing.status === req.status) {
				return ok(false)
			}

			const now = this.clock.now()
			let overlapping: readonly ServicePriceDbSnapshot[] = []
			if (existing.status === "DRAFT" && req.status === "ACTIVE") {
				const overlappingResult = await repos.servicePrices.findOverlappingActive(ctx, existing.serviceCatalogId, existing.effectiveFrom, existing.effectiveTo, existing.id)
				if (overlappingResult.isErr()) {
					return err(overlappingResult.error)
				}
				overlapping = overlappingResult.value
			}

			const planResult = existing.planStatusTransition(req.status, autoCloseActiveOverlap, overlapping, now)
			if (planResult.isErr()) {
				return err(planResult.error)
			}
			if (!planResult.value.hasChanges) {
				return ok(false)
			}

			if (planResult.value.overlapAdjustments.length > 0) {
				if (ctx.signal.aborted) {
					return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
				}
				const adjustResult = await repos.servicePrices.applyOverlapAdjustments(ctx, planResult.value.overlapAdjustments)
				if (adjustResult.isErr()) {
					return err(adjustResult.error)
				}
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const applyResult = await repos.servicePrices.applyStatusTransition(ctx, req.id, planResult.value.status, planResult.value.effectiveTo)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Service price {priceId} transitioned to status {status}", { priceId: req.id, status: req.status })
		}

		return ok(undefined)
	}
}
