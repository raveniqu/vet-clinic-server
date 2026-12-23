import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import {
	type UpdateClinicBusinessHourItemInput,
	planClinicBusinessHoursUpdate,
	validateClinicBusinessHoursUpdate,
} from "src/module/clinic-settings/domain/clinic-business-hours.domain"
import type { ClinicBusinessHoursUnitOfWorkRepos } from "src/module/clinic-settings/domain/clinic-business-hours.repo"

export type UpdateClinicBusinessHoursRequest = {
	readonly items: readonly UpdateClinicBusinessHourItemInput[]
}

export type UpdateClinicBusinessHoursError = DomainValidationError | NotFoundError | RequestAbortedError | UnexpectedError

export interface UpdateClinicBusinessHoursUseCase {
	execute(ctx: RequestContext, req: UpdateClinicBusinessHoursRequest): Promise<Result<void, UpdateClinicBusinessHoursError>>
}

const logger = getLogger(["app", "clinic-settings"])

export class UpdateClinicBusinessHoursService implements UpdateClinicBusinessHoursUseCase {
	private readonly uow: UnitOfWork<ClinicBusinessHoursUnitOfWorkRepos>

	constructor(uow: UnitOfWork<ClinicBusinessHoursUnitOfWorkRepos>) {
		this.uow = uow
	}

	async execute(ctx: RequestContext, req: UpdateClinicBusinessHoursRequest): Promise<Result<void, UpdateClinicBusinessHoursError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const validated = validateClinicBusinessHoursUpdate(req.items)
		if (validated.isErr()) {
			return err(validated.error)
		}

		const sortedIds = validated.value.map((item) => item.id).sort((a, b) => a - b)

		const txResult = await this.uow.run<number, NotFoundError | RequestAbortedError | UnexpectedError>(async (repos) => {
			const existingResult = await repos.clinicBusinessHours.findByIdsForUpdate(ctx, sortedIds)
			if (existingResult.isErr()) {
				return err(existingResult.error)
			}

			const foundIds = new Set(existingResult.value.map((row) => row.id))
			const missingIds = sortedIds.filter((id) => !foundIds.has(id))
			if (missingIds.length > 0) {
				return err(new NotFoundError(`Clinic business hours not found for id(s): ${missingIds.join(", ")}.`))
			}

			if (ctx.signal.aborted) {
				return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
			}

			const updates = planClinicBusinessHoursUpdate(existingResult.value, validated.value)
			for (const update of updates) {
				if (ctx.signal.aborted) {
					return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
				}

				const applyResult = await repos.clinicBusinessHours.applyUpdate(ctx, update.id, update.changes)
				if (applyResult.isErr()) {
					return err(applyResult.error)
				}
			}

			return ok(updates.length)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value > 0) {
			logger.info("Clinic business hours updated ({updatedCount} row(s))", { updatedCount: txResult.value })
		}

		return ok(undefined)
	}
}
