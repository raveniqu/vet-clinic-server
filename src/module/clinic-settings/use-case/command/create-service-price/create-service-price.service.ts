import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import {
	type CreateServicePriceInput,
	type ServicePriceRecord,
	planActiveOverlapAdjustments,
	validateCreateServicePrice,
} from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePriceUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-price.repo"

export type CreateServicePriceRequest = CreateServicePriceInput

export type CreateServicePriceError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface CreateServicePriceUseCase {
	execute(ctx: RequestContext, req: CreateServicePriceRequest): Promise<Result<ServicePriceRecord, CreateServicePriceError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class CreateServicePriceService implements CreateServicePriceUseCase {
	private readonly uow: UnitOfWork<ServicePriceUnitOfWorkRepos>
	private readonly clock: Clock

	constructor(uow: UnitOfWork<ServicePriceUnitOfWorkRepos>, clock: Clock) {
		this.uow = uow
		this.clock = clock
	}

	async execute(ctx: RequestContext, req: CreateServicePriceRequest): Promise<Result<ServicePriceRecord, CreateServicePriceError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = validateCreateServicePrice(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const data = validated.value
		const txResult = await this.uow.run<ServicePriceRecord, CreateServicePriceError>(async (repos) => {
			// Serialize active overlap checks per catalog inside the transaction (ADR-0009).
			const catalogResult = await repos.serviceCatalogs.findByIdForUpdate(ctx, data.serviceCatalogId)
			if (catalogResult.isErr()) {
				return err(catalogResult.error)
			}
			if (catalogResult.value === null) {
				return err(new NotFoundError("Service catalog not found."))
			}

			if (data.status === "ACTIVE") {
				const now = this.clock.now()
				const overlappingResult = await repos.servicePrices.findOverlappingActive(ctx, data.serviceCatalogId, data.effectiveFrom, data.effectiveTo)
				if (overlappingResult.isErr()) {
					return err(overlappingResult.error)
				}

				const adjustmentsResult = planActiveOverlapAdjustments(overlappingResult.value, data.effectiveFrom, data.effectiveTo, data.autoCloseActiveOverlap, now)
				if (adjustmentsResult.isErr()) {
					return err(adjustmentsResult.error)
				}

				if (adjustmentsResult.value.length > 0) {
					if (ctx.signal.aborted) {
						return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
					}
					const applyResult = await repos.servicePrices.applyOverlapAdjustments(ctx, adjustmentsResult.value)
					if (applyResult.isErr()) {
						return err(applyResult.error)
					}
				}
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			return repos.servicePrices.create(ctx, data.serviceCatalogId, data)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Service price {priceId} created for catalog {catalogId} with status {status}", {
			priceId: txResult.value.id,
			catalogId: txResult.value.serviceCatalogId,
			status: txResult.value.status,
		})
		return ok(txResult.value)
	}
}
