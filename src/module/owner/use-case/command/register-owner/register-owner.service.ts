import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { type Clock, toBangkokDateParts } from "src/core/clock"
import { type ConflictError, type DomainValidationError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RandomLettersGenerator } from "src/core/random-letters"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import { Owner } from "src/module/owner/domain/owner.domain"
import type { OwnerUnitOfWorkRepos } from "src/module/owner/domain/owner.repo"
import type { TaxIdCipher } from "src/module/owner/domain/tax-id-cipher"
import type { OwnerCommandIndividualPayload, OwnerCommandJuristicPayload } from "src/module/owner/use-case/command/owner-command"

export type { Clock, RandomLettersGenerator }

export type RegisterIndividualOwnerRequest = OwnerCommandIndividualPayload

export type RegisterJuristicOwnerRequest = OwnerCommandJuristicPayload

export type RegisterOwnerRequest = RegisterIndividualOwnerRequest | RegisterJuristicOwnerRequest

export type RegisterOwnerResult = {
	readonly id: number
}

export type RegisterOwnerError = DomainValidationError | ConflictError | RequestAbortedError | UnexpectedError

export interface RegisterOwnerUseCase {
	execute(ctx: RequestContext, req: RegisterOwnerRequest): Promise<Result<RegisterOwnerResult, RegisterOwnerError>>
}

const logger = getLogger(["app", "owner"])

function formatOwnerCode(yearMonth: string, letters: string, sequenceNumber: number): string {
	return `OWN-${yearMonth}-${letters}${String(sequenceNumber).padStart(4, "0")}`
}

export class RegisterOwnerService implements RegisterOwnerUseCase {
	private readonly uow: UnitOfWork<OwnerUnitOfWorkRepos>
	private readonly clock: Clock
	private readonly taxIdCipher: TaxIdCipher
	private readonly randomLetters: RandomLettersGenerator

	constructor(uow: UnitOfWork<OwnerUnitOfWorkRepos>, clock: Clock, taxIdCipher: TaxIdCipher, randomLetters: RandomLettersGenerator) {
		this.uow = uow
		this.clock = clock
		this.taxIdCipher = taxIdCipher
		this.randomLetters = randomLetters
	}

	async execute(ctx: RequestContext, req: RegisterOwnerRequest): Promise<Result<RegisterOwnerResult, RegisterOwnerError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const dateParts = toBangkokDateParts(this.clock.now())
		const ownerResult = Owner.registerNew(req, {
			taxIdCipher: this.taxIdCipher,
			todayBangkokIso: dateParts.isoDate,
		})
		if (ownerResult.isErr()) {
			return err(ownerResult.error)
		}

		const txResult = await this.uow.run<RegisterOwnerResult, ConflictError | UnexpectedError>(async (repos) => {
			const seqResult = await repos.sequences.nextNumber(ctx, "OWN", dateParts.monthStartIso)
			if (seqResult.isErr()) {
				return err(seqResult.error)
			}

			const ownerCode = formatOwnerCode(dateParts.yearMonth, this.randomLetters.nextTwoLetters(), seqResult.value)
			const createResult = await repos.owners.create(ctx, ownerResult.value, ownerCode)
			if (createResult.isErr()) {
				return err(createResult.error)
			}

			return ok({ id: createResult.value })
		})

		if (txResult.isErr()) {
			return err(txResult.error)
		}

		logger.info("Owner {ownerId} registered", { ownerId: txResult.value.id })
		return ok(txResult.value)
	}
}
