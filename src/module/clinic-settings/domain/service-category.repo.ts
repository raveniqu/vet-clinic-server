import type { Result } from "neverthrow"

import type { ConflictError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { NormalizedNewServiceCategoryData, ServiceCategoryColumnChanges, ServiceCategoryDbSnapshot, ServiceCategoryRecord } from "./service-category.domain"

export interface ServiceCategoryRepository {
	findById(ctx: RequestContext, id: number): Promise<Result<ServiceCategoryDbSnapshot | null, RequestAbortedError | UnexpectedError>>
	findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ServiceCategoryDbSnapshot | null, RequestAbortedError | UnexpectedError>>
	create(ctx: RequestContext, data: NormalizedNewServiceCategoryData): Promise<Result<ServiceCategoryRecord, ConflictError | RequestAbortedError | UnexpectedError>>
	applyUpdate(ctx: RequestContext, id: number, changes: ServiceCategoryColumnChanges): Promise<Result<void, ConflictError | RequestAbortedError | UnexpectedError>>
}

export type ServiceCategoryUnitOfWorkRepos = {
	readonly serviceCategories: ServiceCategoryRepository
}
