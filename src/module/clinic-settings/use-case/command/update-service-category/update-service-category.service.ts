import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { ServiceCategory, type ServiceCategoryDbSnapshot, type UpdateServiceCategoryInput } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"

export type UpdateServiceCategoryRequest = {
	readonly id: number
} & UpdateServiceCategoryInput

export type UpdateServiceCategoryError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface UpdateServiceCategoryUseCase {
	execute(ctx: RequestContext, req: UpdateServiceCategoryRequest): Promise<Result<void, UpdateServiceCategoryError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class UpdateServiceCategoryService implements UpdateServiceCategoryUseCase {
	private readonly uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: UpdateServiceCategoryRequest): Promise<Result<void, UpdateServiceCategoryError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = ServiceCategory.validateUpdate(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<boolean, DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError>(async (repos) => {
			const existingResult = await repos.serviceCategories.findByIdForUpdate(ctx, req.id)
			if (existingResult.isErr()) {
				return err(existingResult.error)
			}
			if (existingResult.value === null) {
				return err(new NotFoundError("Service category not found."))
			}

			const category = ServiceCategory.fromServiceCategoryDb(existingResult.value)
			let parentSnapshot: ServiceCategoryDbSnapshot | null = null
			if (category.isCustom && validated.value.parentCategoryId !== null && validated.value.parentCategoryId !== category.id) {
				const parentResult = await repos.serviceCategories.findById(ctx, validated.value.parentCategoryId)
				if (parentResult.isErr()) {
					return err(parentResult.error)
				}
				if (parentResult.value === null) {
					return err(new NotFoundError("Parent service category not found."))
				}
				parentSnapshot = parentResult.value
			}

			const parentValidation = category.validateUpdateAgainstParent(validated.value, parentSnapshot)
			if (parentValidation.isErr()) {
				return err(parentValidation.error)
			}

			const plan = category.planUpdate(validated.value)
			if (!plan.hasChanges) {
				return ok(false)
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const applyResult = await repos.serviceCategories.applyUpdate(ctx, category.id, plan.changes)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Service category {categoryId} updated", { categoryId: req.id })
		}

		return ok(undefined)
	}
}
