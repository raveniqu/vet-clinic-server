import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicBusinessHourRecord, ClinicBusinessHoursReadRepository } from "src/module/clinic-settings/use-case/query/clinic-business-hours-read.repo"

export type GetClinicBusinessHoursResult = readonly ClinicBusinessHourRecord[]

export type GetClinicBusinessHoursError = RequestAbortedError | UnexpectedError

export interface GetClinicBusinessHoursUseCase {
	execute(ctx: RequestContext): Promise<Result<GetClinicBusinessHoursResult, GetClinicBusinessHoursError>>
}

export class GetClinicBusinessHoursService implements GetClinicBusinessHoursUseCase {
	private readonly readRepo: ClinicBusinessHoursReadRepository

	constructor(readRepo: ClinicBusinessHoursReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext): Promise<Result<GetClinicBusinessHoursResult, GetClinicBusinessHoursError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.listAll(ctx)
		if (result.isErr()) {
			return err(result.error)
		}

		return ok(result.value)
	}
}
