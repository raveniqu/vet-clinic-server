import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicProfileReadRepository, ClinicProfileRecord } from "src/module/clinic-settings/use-case/query/clinic-profile-read.repo"

export type GetClinicProfileResult = ClinicProfileRecord

export type GetClinicProfileError = NotFoundError | RequestAbortedError | UnexpectedError

export interface GetClinicProfileUseCase {
	execute(ctx: RequestContext): Promise<Result<GetClinicProfileResult, GetClinicProfileError>>
}

export class GetClinicProfileService implements GetClinicProfileUseCase {
	private readonly readRepo: ClinicProfileReadRepository

	constructor(readRepo: ClinicProfileReadRepository) {
		this.readRepo = readRepo
	}

	async execute(ctx: RequestContext): Promise<Result<GetClinicProfileResult, GetClinicProfileError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const result = await this.readRepo.getSingleton(ctx)
		if (result.isErr()) {
			return err(result.error)
		}

		if (result.value === null) {
			return err(new NotFoundError("Clinic profile not found."))
		}

		return ok(result.value)
	}
}
