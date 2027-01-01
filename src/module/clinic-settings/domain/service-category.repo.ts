import type { Result } from "neverthrow"

import type { ConflictError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type {
	NormalizedNewServiceCategoryData,
	ServiceCategoryColumnChanges,
	ServiceCategoryDbSnapshot,
	ServiceCategoryDisplayOrderUpdate,
	ServiceCategoryRecord,
} from "./service-category.domain"

export type ServiceCategoryReorderScope = {
	readonly parent: ServiceCategoryDbSnapshot | null
	readonly siblings: readonly ServiceCategoryDbSnapshot[]
}

export interface ServiceCategoryRepository {
	findById(ctx: RequestContext, id: number): Promise<Result<ServiceCategoryDbSnapshot | null, RequestAbortedError | UnexpectedError>>
	findByIds(ctx: RequestContext, ids: readonly number[]): Promise<Result<readonly ServiceCategoryDbSnapshot[], RequestAbortedError | UnexpectedError>>
	findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ServiceCategoryDbSnapshot | null, RequestAbortedError | UnexpectedError>>
	findByIdsForUpdate(ctx: RequestContext, ids: readonly number[]): Promise<Result<readonly ServiceCategoryDbSnapshot[], RequestAbortedError | UnexpectedError>>
	findScopeForReorderForUpdate(ctx: RequestContext, parentCategoryId: number | null): Promise<Result<ServiceCategoryReorderScope, RequestAbortedError | UnexpectedError>>
	findMaxDisplayOrderByParent(ctx: RequestContext, parentCategoryId: number): Promise<Result<number | null, RequestAbortedError | UnexpectedError>>
	hasLinkedServiceCatalogs(ctx: RequestContext, categoryId: number): Promise<Result<boolean, RequestAbortedError | UnexpectedError>>
	create(ctx: RequestContext, data: NormalizedNewServiceCategoryData): Promise<Result<ServiceCategoryRecord, ConflictError | RequestAbortedError | UnexpectedError>>
	applyUpdate(ctx: RequestContext, id: number, changes: ServiceCategoryColumnChanges): Promise<Result<void, ConflictError | RequestAbortedError | UnexpectedError>>
	applyDisplayOrders(ctx: RequestContext, updates: readonly ServiceCategoryDisplayOrderUpdate[]): Promise<Result<void, RequestAbortedError | UnexpectedError>>
	deleteById(ctx: RequestContext, id: number): Promise<Result<void, ConflictError | RequestAbortedError | UnexpectedError>>
}

export type ServiceCategoryUnitOfWorkRepos = {
	readonly serviceCategories: ServiceCategoryRepository
}
