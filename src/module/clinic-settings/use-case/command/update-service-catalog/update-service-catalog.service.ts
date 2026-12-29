import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { ServiceCatalog, type UpdateServiceCatalogInput } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServiceCatalogUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-catalog.repo"

export type UpdateServiceCatalogRequest = {
	readonly id: number
} & UpdateServiceCatalogInput

export type UpdateServiceCatalogError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface UpdateServiceCatalogUseCase {
	execute(ctx: RequestContext, req: UpdateServiceCatalogRequest): Promise<Result<void, UpdateServiceCatalogError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class UpdateServiceCatalogService implements UpdateServiceCatalogUseCase {
	private readonly uow: UnitOfWork<ServiceCatalogUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ServiceCatalogUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: UpdateServiceCatalogRequest): Promise<Result<void, UpdateServiceCatalogError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = ServiceCatalog.validateUpdate(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<boolean, UpdateServiceCatalogError>(async (repos) => {
			const existingResult = await repos.serviceCatalogs.findByIdForUpdate(ctx, req.id)
			if (existingResult.isErr()) {
				return err(existingResult.error)
			}
			if (existingResult.value === null) {
				return err(new NotFoundError("Service catalog not found."))
			}

			// Allow saving edits that keep an already-assigned inactive category; validate and lock only on reassignment.
			if (validated.value.serviceCategoryId !== existingResult.value.serviceCategoryId) {
				const categoryResult = await repos.serviceCategories.findByIdForUpdate(ctx, validated.value.serviceCategoryId)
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
			}

			const catalog = ServiceCatalog.fromServiceCatalogDb(existingResult.value)
			const plan = catalog.planUpdate(validated.value)
			if (!plan.hasChanges) {
				return ok(false)
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const applyResult = await repos.serviceCatalogs.applyUpdate(ctx, catalog.id, plan.changes)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Service catalog {catalogId} updated", { catalogId: req.id })
		}

		return ok(undefined)
	}
}
