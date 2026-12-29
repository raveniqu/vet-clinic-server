import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServicePriceRecord, ServicePriceStatus } from "src/module/clinic-settings/domain/service-price.domain"
import type { ServicePricesReadRepository } from "src/module/clinic-settings/use-case/query/service-price-read.repo"

export type ListServicePricesRequest = {
	readonly serviceCatalogId: number | null
	readonly status: ServicePriceStatus | null
}

export type ListServicePricesResult = readonly ServicePriceRecord[]

export type ListServicePricesError = RequestAbortedError | UnexpectedError

export interface ListServicePricesUseCase {
	execute(ctx: RequestContext, req: ListServicePricesRequest): Promise<Result<ListServicePricesResult, ListServicePricesError>>
}

export class ListServicePricesService implements ListServicePricesUseCase {
	private readonly readRepo: ServicePricesReadRepository

	constructor(readRepo: ServicePricesReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext, req: ListServicePricesRequest): Promise<Result<ListServicePricesResult, ListServicePricesError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.list(ctx, { serviceCatalogId: req.serviceCatalogId, status: req.status })
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(result.value)
	}
}
