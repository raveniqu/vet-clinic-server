import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"

export type ListServiceCategoriesFilter = {
	readonly isActive: boolean | null
}

export interface ServiceCategoriesReadRepository {
	list(ctx: RequestContext, filter: ListServiceCategoriesFilter): Promise<Result<readonly ServiceCategoryRecord[], RequestAbortedError | UnexpectedError>>
}
