import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type ConflictError, type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { type CreateServiceCategoryInput, ServiceCategory, type ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"

export type CreateServiceCategoryRequest = CreateServiceCategoryInput

export type CreateServiceCategoryError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface CreateServiceCategoryUseCase {
	execute(ctx: RequestContext, req: CreateServiceCategoryRequest): Promise<Result<ServiceCategoryRecord, CreateServiceCategoryError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class CreateServiceCategoryService implements CreateServiceCategoryUseCase {
	private readonly uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: CreateServiceCategoryRequest): Promise<Result<ServiceCategoryRecord, CreateServiceCategoryError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = ServiceCategory.validateCreate(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<ServiceCategoryRecord, DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError>(async (repos) => {
			const parentResult = await repos.serviceCategories.findByIdForUpdate(ctx, validated.value.parentCategoryId)
			if (parentResult.isErr()) {
				return err(parentResult.error)
			}
			if (parentResult.value === null) {
				return err(new NotFoundError("Parent service category not found."))
			}

			const parentValidation = ServiceCategory.validateParentForCreate(parentResult.value)
			if (parentValidation.isErr()) {
				return err(parentValidation.error)
			}

			const maxOrderResult = await repos.serviceCategories.findMaxDisplayOrderByParent(ctx, validated.value.parentCategoryId)
			if (maxOrderResult.isErr()) {
				return err(maxOrderResult.error)
			}

			const nextDisplayOrder = ServiceCategory.computeNextSiblingDisplayOrder(maxOrderResult.value)
			if (nextDisplayOrder.isErr()) {
				return err(nextDisplayOrder.error)
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			return repos.serviceCategories.create(ctx, {
				...validated.value,
				displayOrder: nextDisplayOrder.value,
			})
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Service category {categoryId} created", { categoryId: txResult.value.id })
		return ok(txResult.value)
	}
}
