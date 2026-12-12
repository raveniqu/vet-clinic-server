import { type Result, err, ok } from "neverthrow"

import { NotFoundError, RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { TaxIdCipher } from "src/module/owner/domain/tax-id-cipher"
import type { OwnerProfileRecord, OwnerReadRepository } from "src/module/owner/use-case/query/owner-read.repo"

export type GetOwnerByIdRequest = {
	readonly ownerId: number
}

export type GetOwnerByIdResult = OwnerProfileRecord

export type GetOwnerByIdError = NotFoundError | RequestAbortedError | UnexpectedError

export interface GetOwnerByIdUseCase {
	execute(ctx: RequestContext, req: GetOwnerByIdRequest): Promise<Result<GetOwnerByIdResult, GetOwnerByIdError>>
}

export class GetOwnerByIdService implements GetOwnerByIdUseCase {
	private readonly ownerReadRepo: OwnerReadRepository
	private readonly taxIdCipher: TaxIdCipher

	constructor(ownerReadRepo: OwnerReadRepository, taxIdCipher: TaxIdCipher) {
		this.ownerReadRepo = ownerReadRepo
		this.taxIdCipher = taxIdCipher
	}

	async execute(ctx: RequestContext, req: GetOwnerByIdRequest): Promise<Result<GetOwnerByIdResult, GetOwnerByIdError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const recordResult = await this.ownerReadRepo.findActiveById(ctx, req.ownerId)
		if (recordResult.isErr()) {
			return err(recordResult.error)
		}

		const owner = recordResult.value
		if (owner === null) {
			return err(new NotFoundError("Owner not found."))
		}

		if (owner.type === "INDIVIDUAL") {
			if (owner.taxId === null) {
				return ok(owner)
			}
			const decrypted = this.taxIdCipher.decrypt(owner.taxId)
			if (decrypted.isErr()) {
				return err(decrypted.error)
			}
			return ok({
				...owner,
				taxId: decrypted.value,
			})
		}

		return ok(owner)
	}
}
