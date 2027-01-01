import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ServiceCategoryRecord } from "src/module/clinic-settings/domain/service-category.domain"

export interface ServiceCategoriesReadRepository {
	list(ctx: RequestContext): Promise<Result<readonly ServiceCategoryRecord[], RequestAbortedError | UnexpectedError>>
}
