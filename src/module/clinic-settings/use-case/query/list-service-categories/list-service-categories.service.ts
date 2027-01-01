import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { type ServiceCategoryTreeNode, buildServiceCategoryTree } from "src/module/clinic-settings/domain/service-category.domain"
import type { ServiceCategoriesReadRepository } from "src/module/clinic-settings/use-case/query/service-category-read.repo"

export type ListServiceCategoriesResult = readonly ServiceCategoryTreeNode[]

export type ListServiceCategoriesError = RequestAbortedError | UnexpectedError

export interface ListServiceCategoriesUseCase {
	execute(ctx: RequestContext): Promise<Result<ListServiceCategoriesResult, ListServiceCategoriesError>>
}

export class ListServiceCategoriesService implements ListServiceCategoriesUseCase {
	private readonly readRepo: ServiceCategoriesReadRepository

	constructor(readRepo: ServiceCategoriesReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext): Promise<Result<ListServiceCategoriesResult, ListServiceCategoriesError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.list(ctx)
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(buildServiceCategoryTree(result.value))
	}
}
