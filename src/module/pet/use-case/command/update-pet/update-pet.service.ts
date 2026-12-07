import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type Clock, toBangkokDateParts } from "src/core/clock"
import { type ConflictError, DomainValidationError, NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { Pet, type UpdatePetProfileInput } from "src/module/pet/domain/pet.domain"
import type { PetWriteUnitOfWorkRepos } from "src/module/pet/domain/pet.repo"

export type UpdatePetRequest = UpdatePetProfileInput & {
	readonly petId: number
}

export type UpdatePetError = DomainValidationError | NotFoundError | ConflictError | RequestAbortedError | UnexpectedError

export interface UpdatePetUseCase {
	execute(ctx: RequestContext, req: UpdatePetRequest): Promise<Result<void, UpdatePetError>>
}

const logger = getLogger(["app", "pet"])

export class UpdatePetService implements UpdatePetUseCase {
	private readonly uow: UnitOfWork<PetWriteUnitOfWorkRepos>
	private readonly clock: Clock

	constructor(uow: UnitOfWork<PetWriteUnitOfWorkRepos>, clock: Clock) {
		this.uow = uow
		this.clock = clock
	}

	async execute(ctx: RequestContext, req: UpdatePetRequest): Promise<Result<void, UpdatePetError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const dateParts = toBangkokDateParts(this.clock.now())
		const validatedResult = Pet.validateProfileUpdateInput(req, { todayBangkokIso: dateParts.isoDate })
		if (validatedResult.isErr()) {
			return err(validatedResult.error)
		}

		const txResult = await this.uow.run<boolean, DomainValidationError | NotFoundError | ConflictError | UnexpectedError>(async (repos) => {
			const snapshotResult = await repos.pets.findActiveForUpdate(ctx, req.petId)
			if (snapshotResult.isErr()) {
				return err(snapshotResult.error)
			}
			if (snapshotResult.value === null) {
				return err(new NotFoundError("Pet not found."))
			}

			const ownerExists = await repos.pets.lockActiveOwnerForKeyShare(ctx, validatedResult.value.ownerId)
			if (ownerExists.isErr()) {
				return err(ownerExists.error)
			}
			if (!ownerExists.value) {
				return err(new DomainValidationError("Active owner not found."))
			}

			const speciesBreed = await repos.pets.verifySpeciesAndBreed(ctx, validatedResult.value.speciesId, validatedResult.value.breedId)
			if (speciesBreed.isErr()) {
				return err(speciesBreed.error)
			}
			if (!speciesBreed.value.speciesExists) {
				return err(new DomainValidationError("Pet species not found."))
			}
			if (!speciesBreed.value.breedMatchesSpecies) {
				return err(new DomainValidationError("Pet breed does not belong to the specified species."))
			}

			const pet = Pet.fromPetDb(snapshotResult.value)
			const plan = pet.planProfileUpdate(validatedResult.value)
			if (!plan.hasChanges) {
				return ok(false)
			}

			const applyResult = await repos.pets.applyProfileUpdate(ctx, req.petId, plan)
			if (applyResult.isErr()) {
				return err(applyResult.error)
			}

			return ok(true)
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		if (txResult.value) {
			logger.info("Pet {petId} updated", { petId: req.petId })
		}

		return ok(undefined)
	}
}
