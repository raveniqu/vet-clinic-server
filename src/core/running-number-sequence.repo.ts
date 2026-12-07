import type { Result } from "neverthrow"

import type { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"

export interface RunningNumberSequenceRepository {
	nextNumber(ctx: RequestContext, prefix: string, sequenceDate: string): Promise<Result<number, UnexpectedError>>
}
