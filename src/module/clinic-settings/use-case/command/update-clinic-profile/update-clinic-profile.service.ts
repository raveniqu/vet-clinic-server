import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { ClinicProfile, type UpdateClinicProfileInput } from "src/module/clinic-settings/domain/clinic-profile.domain"
import type { ClinicProfileUnitOfWorkRepos } from "src/module/clinic-settings/domain/clinic-profile.repo"

export type UpdateClinicProfileRequest = UpdateClinicProfileInput & {
	readonly id: number
}

export type UpdateClinicProfileError = DomainValidationError | NotFoundError | RequestAbortedError | UnexpectedError

export interface UpdateClinicProfileUseCase {
	execute(ctx: RequestContext, req: UpdateClinicProfileRequest): Promise<Result<void, UpdateClinicProfileError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class UpdateClinicProfileService implements UpdateClinicProfileUseCase {
	private readonly uow: UnitOfWork<ClinicProfileUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ClinicProfileUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: UpdateClinicProfileRequest): Promise<Result<void, UpdateClinicProfileError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = ClinicProfile.validateUpdate(req)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const txResult = await this.uow.run<boolean, NotFoundError | RequestAbortedError | UnexpectedError>(async (repos) => {
			const existing = await repos.clinicProfiles.findByIdForUpdate(ctx, req.id)
			if (existing.isErr()) {
				return err(existing.error)
			}
			if (existing.value === null) {
				return err(new NotFoundError("Clinic profile not found."))
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const plan = ClinicProfile.fromClinicProfileDb(existing.value).planUpdate(validated.value)
			if (!plan.hasChanges) {
				return ok(false)
			}

			const applyResult = await repos.clinicProfiles.applyUpdate(ctx, req.id, plan.changes)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Clinic profile {clinicProfileId} updated", { clinicProfileId: req.id })
		}

		return ok(undefined)
	}
}
