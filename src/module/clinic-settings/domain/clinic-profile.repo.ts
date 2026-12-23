import type { Result } from "neverthrow"

import type { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { ClinicProfileColumnChanges, ClinicProfileDbSnapshot } from "./clinic-profile.domain"

export interface ClinicProfileRepository {
	findByIdForUpdate(ctx: RequestContext, id: number): Promise<Result<ClinicProfileDbSnapshot | null, UnexpectedError>>
	applyUpdate(ctx: RequestContext, id: number, changes: ClinicProfileColumnChanges): Promise<Result<void, UnexpectedError>>
}

export type ClinicProfileUnitOfWorkRepos = {
	readonly clinicProfiles: ClinicProfileRepository
}
