import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServicePriceRecord, ServicePriceStatus } from "src/module/clinic-settings/domain/service-price.domain"

export type ListServicePricesFilter = {
	readonly serviceCatalogId: number | null
	readonly status: ServicePriceStatus | null
}

export interface ServicePricesReadRepository {
	list(ctx: RequestContext, filter: ListServicePricesFilter): Promise<Result<readonly ServicePriceRecord[], RequestAbortedError | UnexpectedError>>
}
