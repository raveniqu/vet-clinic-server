import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { type CreateServiceCatalogInput, ServiceCatalog, type ServiceCatalogWithInitialPriceRecord } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServiceCatalogUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-catalog.repo"

export type CreateServiceCatalogRequest = CreateServiceCatalogInput

export type CreateServiceCatalogError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface CreateServiceCatalogUseCase {
	execute(ctx: RequestContext, req: CreateServiceCatalogRequest): Promise<Result<ServiceCatalogWithInitialPriceRecord, CreateServiceCatalogError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class CreateServiceCatalogService implements CreateServiceCatalogUseCase {
	private readonly uow: UnitOfWork<ServiceCatalogUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ServiceCatalogUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: CreateServiceCatalogRequest): Promise<Result<ServiceCatalogWithInitialPriceRecord, CreateServiceCatalogError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = ServiceCatalog.validateCreate(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<ServiceCatalogWithInitialPriceRecord, CreateServiceCatalogError>(async (repos) => {
			// Lock category row so concurrent deactivation cannot slip past validation.
			const categoryResult = await repos.serviceCategories.findByIdForUpdate(ctx, validated.value.catalog.serviceCategoryId)
			if (categoryResult.isErr()) {
				return err(categoryResult.error)
			}
			if (categoryResult.value === null) {
				return err(new NotFoundError("Service category not found."))
			}

			const categoryValidation = ServiceCatalog.validateCategoryForAssignment(categoryResult.value)
			if (categoryValidation.isErr()) {
				return err(categoryValidation.error)
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const catalogResult = await repos.serviceCatalogs.create(ctx, validated.value.catalog)
			if (catalogResult.isErr()) {
				return err(catalogResult.error)
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const priceResult = await repos.servicePrices.create(ctx, catalogResult.value.id, validated.value.initialPrice)
			if (priceResult.isErr()) {
				return err(priceResult.error)
			}

			return ok({
				...catalogResult.value,
				categoryCode: categoryResult.value.code,
				initialPrice: priceResult.value,
			})
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Service catalog {catalogId} created with initial price {priceId}", {
			catalogId: txResult.value.id,
			priceId: txResult.value.initialPrice.id,
		})
		return ok(txResult.value)
	}
}
