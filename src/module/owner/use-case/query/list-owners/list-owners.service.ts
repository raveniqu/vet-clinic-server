import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { AcquisitionChannel } from "src/module/owner/domain/owner.domain"
import type { TaxIdCipher } from "src/module/owner/domain/tax-id-cipher"
import type { OwnerListItemRecord, OwnerReadRepository, OwnerSort } from "src/module/owner/use-case/query/owner-read.repo"

const THIRTEEN_DIGIT_PATTERN = /^[0-9]{13}$/

export type ListOwnersRequest = {
	readonly page: number
	readonly limit: number
	readonly search: string | null
	readonly type: "INDIVIDUAL" | "JURISTIC" | null
	readonly acquisitionChannel: AcquisitionChannel | null
	readonly createdFrom: Date | null
	readonly createdTo: Date | null
	readonly sort: OwnerSort
}

export type ListOwnersResult = {
	readonly page: number
	readonly limit: number
	readonly totalItems: number
	readonly totalPages: number
	readonly hasNext: boolean
	readonly hasPrev: boolean
	readonly items: readonly OwnerListItemRecord[]
}

export type ListOwnersError = RequestAbortedError | UnexpectedError

export interface ListOwnersUseCase {
	execute(ctx: RequestContext, req: ListOwnersRequest): Promise<Result<ListOwnersResult, ListOwnersError>>
}

function maskIndividualTaxId(plainTaxId: string): Result<string, UnexpectedError> {
	if (!THIRTEEN_DIGIT_PATTERN.test(plainTaxId)) {
		return err(new UnexpectedError("Decrypted individual tax_id has invalid format", null))
	}
	return ok(`${plainTaxId.slice(0, 3)}XXXXXX${plainTaxId.slice(9)}`)
}

export class ListOwnersService implements ListOwnersUseCase {
	private readonly ownerReadRepo: OwnerReadRepository
	private readonly taxIdCipher: TaxIdCipher

	constructor(ownerReadRepo: OwnerReadRepository, taxIdCipher: TaxIdCipher) {
		this.ownerReadRepo = ownerReadRepo
		this.taxIdCipher = taxIdCipher
	}

	async execute(ctx: RequestContext, req: ListOwnersRequest): Promise<Result<ListOwnersResult, ListOwnersError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		let taxIdSearch: { readonly plain: string; readonly hash: string } | null = null
		if (req.search !== null && THIRTEEN_DIGIT_PATTERN.test(req.search)) {
			const hashResult = this.taxIdCipher.hash(req.search)
			if (hashResult.isErr()) {
				return err(hashResult.error)
			}
			taxIdSearch = { plain: req.search, hash: hashResult.value }
		}

		const pageResult = await this.ownerReadRepo.listActive(ctx, {
			page: req.page,
			limit: req.limit,
			search: req.search,
			taxIdSearch: taxIdSearch,
			type: req.type,
			acquisitionChannel: req.acquisitionChannel,
			createdFrom: req.createdFrom,
			createdTo: req.createdTo,
			sort: req.sort,
		})
		if (pageResult.isErr()) {
			return err(pageResult.error)
		}

		const maskedItems: OwnerListItemRecord[] = []
		for (const item of pageResult.value.items) {
			if (item.type === "INDIVIDUAL") {
				if (item.taxId === null) {
					maskedItems.push(item)
					continue
				}
				const decrypted = this.taxIdCipher.decrypt(item.taxId)
				if (decrypted.isErr()) {
					return err(decrypted.error)
				}
				const masked = maskIndividualTaxId(decrypted.value)
				if (masked.isErr()) {
					return err(masked.error)
				}
				maskedItems.push({
					...item,
					taxId: masked.value,
				})
			} else {
				maskedItems.push(item)
			}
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
			items: maskedItems,
		})
	}
}
