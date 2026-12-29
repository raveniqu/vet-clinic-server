import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogRecord } from "src/module/clinic-settings/domain/service-catalog.domain"
import type { ServiceCatalogsReadRepository } from "src/module/clinic-settings/use-case/query/service-catalog-read.repo"

export type GetServiceCatalogRequest = {
	readonly id: number
}

export type GetServiceCatalogError = NotFoundError | RequestAbortedError | UnexpectedError

export interface GetServiceCatalogUseCase {
	execute(ctx: RequestContext, req: GetServiceCatalogRequest): Promise<Result<ServiceCatalogRecord, GetServiceCatalogError>>
}

export class GetServiceCatalogService implements GetServiceCatalogUseCase {
	private readonly readRepo: ServiceCatalogsReadRepository

	constructor(readRepo: ServiceCatalogsReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext, req: GetServiceCatalogRequest): Promise<Result<ServiceCatalogRecord, GetServiceCatalogError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.findById(ctx, req.id)
		if (result.isErr()) {
			return err(result.error)
		}
		if (result.value === null) {
			return err(new NotFoundError("Service catalog not found."))
		}

		return ok(result.value)
	}
}
