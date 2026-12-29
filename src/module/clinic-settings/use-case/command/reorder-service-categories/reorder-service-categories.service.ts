import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { type ReorderServiceCategoriesInput, ServiceCategory } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoryUnitOfWorkRepos } from "src/module/clinic-settings/domain/service-category.repo"

export type ReorderServiceCategoriesRequest = ReorderServiceCategoriesInput

export type ReorderServiceCategoriesError = DomainValidationError | NotFoundError | RequestAbortedError | UnexpectedError

export interface ReorderServiceCategoriesUseCase {
	execute(ctx: RequestContext, req: ReorderServiceCategoriesRequest): Promise<Result<void, ReorderServiceCategoriesError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class ReorderServiceCategoriesService implements ReorderServiceCategoriesUseCase {
	private readonly uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ServiceCategoryUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: ReorderServiceCategoriesRequest): Promise<Result<void, ReorderServiceCategoriesError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = ServiceCategory.validateReorder(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<number, ReorderServiceCategoriesError>(async (repos) => {
			const scopeResult = await repos.serviceCategories.findScopeForReorderForUpdate(ctx, validated.value.parentCategoryId)
			if (scopeResult.isErr()) {
				return err(scopeResult.error)
			}

			const { parent, siblings } = scopeResult.value
			if (validated.value.parentCategoryId !== null) {
				if (parent === null) {
					return err(new NotFoundError("Parent service category not found."))
				}
				const parentValidation = ServiceCategory.validateReorderParent(parent)
				if (parentValidation.isErr()) {
					return err(parentValidation.error)
				}
			}

			const siblingIds = new Set(siblings.map((sibling) => sibling.id))
			const outsideScopeIds = validated.value.sortedIds.filter((id) => !siblingIds.has(id))
			if (outsideScopeIds.length > 0) {
				const foundResult = await repos.serviceCategories.findByIds(ctx, outsideScopeIds)
				if (foundResult.isErr()) {
					return err(foundResult.error)
				}
				const foundIds = new Set(foundResult.value.map((row) => row.id))
				const hasMissing = outsideScopeIds.some((id) => !foundIds.has(id))
				if (hasMissing) {
					return err(new NotFoundError("One or more service categories were not found."))
				}
				return err(new DomainValidationError("All service category IDs must belong to the target parent."))
			}

			const planResult = ServiceCategory.planReorder(validated.value.sortedIds, siblings)
			if (planResult.isErr()) {
				return err(planResult.error)
			}
			if (planResult.value.length === 0) {
				return ok(0)
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const applyResult = await repos.serviceCategories.applyDisplayOrders(ctx, planResult.value)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(planResult.value.length)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value > 0) {
			logger.info("Service categories reordered under parent {parentCategoryId} ({count} updated)", {
				parentCategoryId: validated.value.parentCategoryId,
				count: txResult.value,
			})
		}

		return ok(undefined)
	}
}
