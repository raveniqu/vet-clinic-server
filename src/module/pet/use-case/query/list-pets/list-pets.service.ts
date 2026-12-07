import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PetListItemRecord, PetReadRepository, PetSort } from "src/module/pet/use-case/query/pet-read.repo"

export type ListPetsRequest = {
	readonly page: number
	readonly limit: number
	readonly search: string | null
	readonly ownerId: number | null
	readonly sort: PetSort
}

export type ListPetsResult = {
	readonly page: number
	readonly limit: number
	readonly totalItems: number
	readonly totalPages: number
	readonly hasNext: boolean
	readonly hasPrev: boolean
	readonly items: readonly PetListItemRecord[]
}

export type ListPetsError = RequestAbortedError | UnexpectedError

export interface ListPetsUseCase {
	execute(ctx: RequestContext, req: ListPetsRequest): Promise<Result<ListPetsResult, ListPetsError>>
}

export class ListPetsService implements ListPetsUseCase {
	private readonly petReadRepo: PetReadRepository

	constructor(petReadRepo: PetReadRepository) {
		this.petReadRepo = petReadRepo
	}

	async execute(ctx: RequestContext, req: ListPetsRequest): Promise<Result<ListPetsResult, ListPetsError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const pageResult = await this.petReadRepo.listActive(ctx, {
			page: req.page,
			limit: req.limit,
			search: req.search,
			ownerId: req.ownerId,
			sort: req.sort,
		})
		if (pageResult.isErr()) {
			return err(pageResult.error)
		}

		const totalItems = pageResult.value.totalItems
		const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / req.limit)

		return ok({
			page: req.page,
			limit: req.limit,
			totalItems: totalItems,
			totalPages: totalPages,
			hasNext: req.page < totalPages,
			hasPrev: req.page > 1 && req.page <= totalPages,
			items: pageResult.value.items,
		})
	}
}
