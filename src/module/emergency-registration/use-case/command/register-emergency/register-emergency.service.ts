import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type Clock, toBangkokDateParts } from "src/core/clock"
import { type ConflictError, DomainValidationError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RandomLettersGenerator } from "src/core/random-letters"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { EmergencyRegistration, type EmergencyRegistrationInput } from "src/module/emergency-registration/domain/emergency-registration.domain"
import type { EmergencyRegistrationUnitOfWorkRepos } from "src/module/emergency-registration/domain/emergency-registration.repo"

export type RegisterEmergencyRequest = EmergencyRegistrationInput

export type RegisterEmergencyResult = {
	readonly ownerId: number
	readonly petId: number
}

export type RegisterEmergencyError = DomainValidationError | ConflictError | RequestAbortedError | UnexpectedError

export interface RegisterEmergencyUseCase {
	execute(ctx: RequestContext, req: RegisterEmergencyRequest): Promise<Result<RegisterEmergencyResult, RegisterEmergencyError>>
}

const logger = getLogger(["app", "emergency-registration"])

function formatRunningCode(prefix: "OWN" | "PET", yearMonth: string, letters: string, sequenceNumber: number): string {
	return `${prefix}-${yearMonth}-${letters}${String(sequenceNumber).padStart(4, "0")}`
}

export class RegisterEmergencyService implements RegisterEmergencyUseCase {
	private readonly uow: UnitOfWork<EmergencyRegistrationUnitOfWorkRepos>
	private readonly clock: Clock
	private readonly randomLetters: RandomLettersGenerator

	constructor(uow: UnitOfWork<EmergencyRegistrationUnitOfWorkRepos>, clock: Clock, randomLetters: RandomLettersGenerator) {
		this.uow = uow
		this.clock = clock
		this.randomLetters = randomLetters
	}

	async execute(ctx: RequestContext, req: RegisterEmergencyRequest): Promise<Result<RegisterEmergencyResult, RegisterEmergencyError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const registrationResult = EmergencyRegistration.registerNew(req)
		if (registrationResult.isErr()) {
			return err(registrationResult.error)
		}
		const registration = registrationResult.value
		const dateParts = toBangkokDateParts(this.clock.now())

		const txResult = await this.uow.run<RegisterEmergencyResult, DomainValidationError | ConflictError | UnexpectedError>(async (repos) => {
			const speciesResult = await repos.emergencyRegistrations.speciesExists(ctx, registration.petSpeciesId)
			if (speciesResult.isErr()) {
				return err(speciesResult.error)
			}
			if (!speciesResult.value) {
				return err(new DomainValidationError("Pet species not found."))
			}

			const ownSeqResult = await repos.sequences.nextNumber(ctx, "OWN", dateParts.monthStartIso)
			if (ownSeqResult.isErr()) {
				return err(ownSeqResult.error)
			}
			const ownerCode = formatRunningCode("OWN", dateParts.yearMonth, this.randomLetters.nextTwoLetters(), ownSeqResult.value)

			const ownerResult = await repos.emergencyRegistrations.createOwner(ctx, registration, ownerCode)
			if (ownerResult.isErr()) {
				return err(ownerResult.error)
			}
			const ownerId = ownerResult.value

			const petSeqResult = await repos.sequences.nextNumber(ctx, "PET", dateParts.monthStartIso)
			if (petSeqResult.isErr()) {
				return err(petSeqResult.error)
			}
			const petCode = formatRunningCode("PET", dateParts.yearMonth, this.randomLetters.nextTwoLetters(), petSeqResult.value)

			const petResult = await repos.emergencyRegistrations.createPet(ctx, ownerId, registration, petCode)
			if (petResult.isErr()) {
				return err(petResult.error)
			}

			return ok({ ownerId: ownerId, petId: petResult.value })
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Emergency registration created owner {ownerId} and pet {petId}", {
			ownerId: txResult.value.ownerId,
			petId: txResult.value.petId,
		})
		return ok(txResult.value)
	}
}
