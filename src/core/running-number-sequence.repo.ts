import type { Result } from "neverthrow"

import type { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"

export type RunningCodePrefix = "OWN" | "PET"

export function formatRunningCode(prefix: RunningCodePrefix, yearMonth: string, letters: string, sequenceNumber: number): string {
	return `${prefix}-${yearMonth}-${letters}${String(sequenceNumber).padStart(4, "0")}`
}

export interface RunningNumberSequenceRepository {
	nextNumber(ctx: RequestContext, prefix: string, sequenceDate: string): Promise<Result<number, UnexpectedError>>
}
