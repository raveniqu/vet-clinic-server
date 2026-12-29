import type { Result } from "neverthrow"

import type { ConflictError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { NormalizedNewServiceCatalogData, ServiceCatalogColumnChanges, ServiceCatalogCreatedRecord, ServiceCatalogDbSnapshot } from "./service-catalog.domain"
import type { ServiceCategoryRepository } from "./service-category.repo"
import type { ServicePriceRepository } from "./service-price.repo"

export interface ServiceCatalogRepository {
	findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ServiceCatalogDbSnapshot | null, RequestAbortedError | UnexpectedError>>
	create(ctx: RequestContext, data: NormalizedNewServiceCatalogData): Promise<Result<ServiceCatalogCreatedRecord, ConflictError | RequestAbortedError | UnexpectedError>>
	applyUpdate(ctx: RequestContext, id: number, changes: ServiceCatalogColumnChanges): Promise<Result<void, ConflictError | RequestAbortedError | UnexpectedError>>
}

export type ServiceCatalogUnitOfWorkRepos = {
	readonly serviceCategories: ServiceCategoryRepository
	readonly serviceCatalogs: ServiceCatalogRepository
	readonly servicePrices: Pick<ServicePriceRepository, "create">
}
