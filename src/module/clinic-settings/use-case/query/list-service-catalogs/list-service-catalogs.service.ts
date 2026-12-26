import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogRecord, ServiceCatalogStatus } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServiceCatalogsReadRepository } from "src/module/clinic-settings/use-case/query/service-catalog-read.repo"

export type ListServiceCatalogsRequest = {
	readonly categoryId: number | null
	readonly status: ServiceCatalogStatus | null
}

export type ListServiceCatalogsResult = readonly ServiceCatalogRecord[]

export type ListServiceCatalogsError = RequestAbortedError | UnexpectedError

export interface ListServiceCatalogsUseCase {
	execute(ctx: RequestContext, req: ListServiceCatalogsRequest): Promise<Result<ListServiceCatalogsResult, ListServiceCatalogsError>>
}

export class ListServiceCatalogsService implements ListServiceCatalogsUseCase {
	private readonly readRepo: ServiceCatalogsReadRepository

	constructor(readRepo: ServiceCatalogsReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext, req: ListServiceCatalogsRequest): Promise<Result<ListServiceCatalogsResult, ListServiceCatalogsError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.list(ctx, { categoryId: req.categoryId, status: req.status })
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(result.value)
	}
}
