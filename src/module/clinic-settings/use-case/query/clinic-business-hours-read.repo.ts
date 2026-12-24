import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"

export type ClinicBusinessHourRecord = {
	readonly id: number
	readonly dayOfWeek: number
	readonly openTime: string
	readonly closeTime: string
	readonly isOpen: boolean
	readonly createdAt: string
	readonly updatedAt: string
}

export interface ClinicBusinessHoursReadRepository {
	listAll(ctx: RequestContext): Promise<Result<readonly ClinicBusinessHourRecord[], RequestAbortedError | UnexpectedError>>
}
