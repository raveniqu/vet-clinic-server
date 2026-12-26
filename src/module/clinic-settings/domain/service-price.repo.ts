import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCatalogRepository } from "./service-catalog.repo"
import type {
	NormalizedNewServicePriceData,
	ServicePriceDbSnapshot,
	ServicePriceDraftColumnChanges,
	ServicePriceOverlapAdjustment,
	ServicePriceRecord,
	ServicePriceTransitionTargetStatus,
} from "./service-price.domain"

export interface ServicePriceRepository {
	findCatalogIdById(ctx: RequestContext, id: number): Promise<Result<number | null, RequestAbortedError | UnexpectedError>>
	findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ServicePriceDbSnapshot | null, RequestAbortedError | UnexpectedError>>
	findOverlappingActive(
		ctx: RequestContext,
		serviceCatalogId: number,
		effectiveFrom: Date,
		effectiveTo: Date | null,
		excludeId?: number
	): Promise<Result<readonly ServicePriceDbSnapshot[], RequestAbortedError | UnexpectedError>>
	create(ctx: RequestContext, serviceCatalogId: number, data: NormalizedNewServicePriceData): Promise<Result<ServicePriceRecord, RequestAbortedError | UnexpectedError>>
	applyOverlapAdjustments(ctx: RequestContext, adjustments: readonly ServicePriceOverlapAdjustment[]): Promise<Result<void, RequestAbortedError | UnexpectedError>>
	applyDraftUpdate(ctx: RequestContext, id: number, changes: ServicePriceDraftColumnChanges): Promise<Result<void, RequestAbortedError | UnexpectedError>>
	applyStatusTransition(
		ctx: RequestContext,
		id: number,
		status: ServicePriceTransitionTargetStatus,
		effectiveTo?: Date
	): Promise<Result<void, RequestAbortedError | UnexpectedError>>
}

export type ServicePriceUnitOfWorkRepos = {
	readonly serviceCatalogs: Pick<ServiceCatalogRepository, "findByIdForUpdate">
	readonly servicePrices: ServicePriceRepository
}
