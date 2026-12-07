import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type Clock, toBangkokDateParts } from "src/core/clock"
import { type ConflictError, DomainValidationError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RandomLettersGenerator } from "src/core/random-letters"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { Pet, type RegisterPetInput } from "src/module/pet/domain/pet.domain"
import type { PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"

export type RegisterPetRequest = RegisterPetInput

export type RegisterPetResult = {
	readonly id: number
}

export type RegisterPetError = DomainValidationError | ConflictError | RequestAbortedError | UnexpectedError

export interface RegisterPetUseCase {
	execute(ctx: RequestContext, req: RegisterPetRequest): Promise<Result<RegisterPetResult, RegisterPetError>>
}

const logger = getLogger(["app", "pet"])

function formatPetCode(yearMonth: string, letters: string, sequenceNumber: number): string {
	return `PET-${yearMonth}-${letters}${String(sequenceNumber).padStart(4, "0")}`
}

export class RegisterPetService implements RegisterPetUseCase {
	private readonly uow: UnitOfWork<PetWriteUnitOfWorkRepos>
	private readonly clock: Clock
	private readonly randomLetters: RandomLettersGenerator

	constructor(uow: UnitOfWork<PetWriteUnitOfWorkRepos>, clock: Clock, randomLetters: RandomLettersGenerator) {
		this.uow = uow
		this.clock = clock
		this.randomLetters = randomLetters
	}

	async execute(ctx: RequestContext, req: RegisterPetRequest): Promise<Result<RegisterPetResult, RegisterPetError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const dateParts = toBangkokDateParts(this.clock.now())
		const petResult = Pet.registerNew(req, { todayBangkokIso: dateParts.isoDate })
		if (petResult.isErr()) {
			return err(petResult.error)
		}

		const txResult = await this.uow.run<RegisterPetResult, DomainValidationError | ConflictError | UnexpectedError>(async (repos) => {
			const ownerExists = await repos.pets.lockActiveOwnerForKeyShare(ctx, petResult.value.ownerId)
			if (ownerExists.isErr()) {
				return err(ownerExists.error)
			}
			if (!ownerExists.value) {
				return err(new DomainValidationError("Active owner not found."))
			}

			const speciesBreed = await repos.pets.verifySpeciesAndBreed(ctx, petResult.value.speciesId, petResult.value.breedId)
			if (speciesBreed.isErr()) {
				return err(speciesBreed.error)
			}
			if (!speciesBreed.value.speciesExists) {
				return err(new DomainValidationError("Pet species not found."))
			}
			if (!speciesBreed.value.breedMatchesSpecies) {
				return err(new DomainValidationError("Pet breed does not belong to the specified species."))
			}

			const seqResult = await repos.sequences.nextNumber(ctx, "PET", dateParts.monthStartIso)
			if (seqResult.isErr()) {
				return err(seqResult.error)
			}

			const petCode = formatPetCode(dateParts.yearMonth, this.randomLetters.nextTwoLetters(), seqResult.value)
			const createResult = await repos.pets.create(ctx, petResult.value, petCode)
			if (createResult.isErr()) {
				return err(createResult.error)
			}

			return ok({ id: createResult.value })
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Pet {petId} registered for owner {ownerId}", {
			petId: txResult.value.id,
			ownerId: petResult.value.ownerId,
		})
		return ok(txResult.value)
	}
}
