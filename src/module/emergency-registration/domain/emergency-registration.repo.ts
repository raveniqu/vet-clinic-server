import type { Result } from "neverthrow"

import type { ConflictError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { RunningNumberSequenceRepository } from "src/core/running-number-sequence.repo"
import type { EmergencyRegistration } from "./emergency-registration.domain"

export interface EmergencyRegistrationRepository {
	speciesExists(ctx: RequestContext, speciesId: number): Promise<Result<boolean, UnexpectedError>>
	createOwner(ctx: RequestContext, registration: EmergencyRegistration, ownerCode: string): Promise<Result<number, ConflictError | UnexpectedError>>
	createPet(ctx: RequestContext, ownerId: number, registration: EmergencyRegistration, petCode: string): Promise<Result<number, UnexpectedError>>
}

export type EmergencyRegistrationUnitOfWorkRepos = {
	readonly emergencyRegistrations: EmergencyRegistrationRepository
	readonly sequences: RunningNumberSequenceRepository
}
