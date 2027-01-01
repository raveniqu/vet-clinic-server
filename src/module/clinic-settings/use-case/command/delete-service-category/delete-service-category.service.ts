import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { SERVICE_CATEGORY_LINKED_CATALOG_MESSAGE, ServiceCategory } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"

export type DeleteServiceCategoryRequest = {
	readonly id: number
}

export type DeleteServiceCategoryError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface DeleteServiceCategoryUseCase {
	execute(ctx: RequestContext, req: DeleteServiceCategoryRequest): Promise<Result<void, DeleteServiceCategoryError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class DeleteServiceCategoryService implements DeleteServiceCategoryUseCase {
	private readonly uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: DeleteServiceCategoryRequest): Promise<Result<void, DeleteServiceCategoryError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const txResult = await this.uow.run<void, DeleteServiceCategoryError>(async (repos) => {
			// Single-row lock avoids deadlocks with concurrent PATCH /reorder.
			const existingResult = await repos.serviceCategories.findByIdForUpdate(ctx, req.id)
			if (existingResult.isErr()) {
				return err(existingResult.error)
			}
			if (existingResult.value === null) {
				return err(new NotFoundError("Service category not found."))
			}

			const category = ServiceCategory.fromServiceCategoryDb(existingResult.value)
			const deleteValidation = category.validateDelete()
			if (deleteValidation.isErr()) {
				return err(deleteValidation.error)
			}

			const linkedResult = await repos.serviceCategories.hasLinkedServiceCatalogs(ctx, category.id)
			if (linkedResult.isErr()) {
				return err(linkedResult.error)
			}
			if (linkedResult.value) {
				return err(new ConflictError(SERVICE_CATEGORY_LINKED_CATALOG_MESSAGE, null))
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			return repos.serviceCategories.deleteById(ctx, category.id)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Service category {categoryId} deleted", { categoryId: req.id })
		return ok(undefined)
	}
}
