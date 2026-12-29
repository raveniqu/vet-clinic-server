import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogRecord, ServiceCatalogStatus } from "src/module/clinic-settings/domain/service-catalog.domain"

export type ListServiceCatalogsFilter = {
	readonly categoryId: number | null
	readonly status: ServiceCatalogStatus | null
}

export interface ServiceCatalogsReadRepository {
	list(ctx: RequestContext, filter: ListServiceCatalogsFilter): Promise<Result<readonly ServiceCatalogRecord[], RequestAbortedError | UnexpectedError>>
	findById(ctx: RequestContext, id: number): Promise<Result<ServiceCatalogRecord | null, RequestAbortedError | UnexpectedError>>
}
