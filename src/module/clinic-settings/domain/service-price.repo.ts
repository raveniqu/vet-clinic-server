import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { NormalizedNewServicePriceData, ServicePriceRecord } from "./service-price.domain"

export interface ServicePriceRepository {
	create(ctx: RequestContext, serviceCatalogId: number, data: NormalizedNewServicePriceData): Promise<Result<ServicePriceRecord, RequestAbortedError | UnexpectedError>>
}
