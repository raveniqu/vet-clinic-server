import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicBusinessHourColumnChanges, ClinicBusinessHourDbSnapshot } from "./clinic-business-hours.domain"

export interface ClinicBusinessHoursRepository {
	findByIdsForUpdate(ctx: RequestContext, ids: readonly number[]): Promise<Result<readonly ClinicBusinessHourDbSnapshot[], RequestAbortedError | UnexpectedError>>
	applyUpdate(ctx: RequestContext, id: number, changes: ClinicBusinessHourColumnChanges): Promise<Result<void, RequestAbortedError | UnexpectedError>>
}

export type ClinicBusinessHoursUnitOfWorkRepos = {
	readonly clinicBusinessHours: ClinicBusinessHoursRepository
}
