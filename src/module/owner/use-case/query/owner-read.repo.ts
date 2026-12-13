import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { AcquisitionChannel, IndividualOwnerPrefix, JuristicOwnerPrefix, OwnerGender } from "src/module/owner/domain/owner.domain"

export type OwnerProfileAddressRecord = {
	readonly id: number
	readonly isDefault: boolean
	readonly addressLine: string
	readonly subdistrict: string
	readonly district: string
	readonly province: string
	readonly postalCode: string
}

export type OwnerProfileAddressesRecord = {
	readonly residential: OwnerProfileAddressRecord | null
	readonly billing: OwnerProfileAddressRecord | null
}

export type OwnerProfileConsentsRecord = {
	readonly privacyPolicy: boolean
	readonly appointment: boolean
}

type OwnerProfileBaseRecord = {
	readonly id: number
	readonly ownerCode: string
	readonly firstName: string
	readonly phoneNo: string
	readonly email: string | null
	readonly lineId: string | null
	readonly acquisitionChannel: AcquisitionChannel
	readonly addresses: OwnerProfileAddressesRecord
	readonly consents: OwnerProfileConsentsRecord
	readonly createdAt: string
	readonly updatedAt: string
}

export type IndividualOwnerProfileRecord = OwnerProfileBaseRecord & {
	readonly type: "INDIVIDUAL"
	readonly prefix: IndividualOwnerPrefix
	readonly lastName: string | null
	readonly taxId: string | null
	readonly dateOfBirth: string | null
	readonly gender: OwnerGender | null
}

export type JuristicOwnerProfileRecord = OwnerProfileBaseRecord & {
	readonly type: "JURISTIC"
	readonly prefix: JuristicOwnerPrefix
	readonly lastName: null
	readonly taxId: string
	readonly dateOfBirth: null
	readonly gender: null
}

export type OwnerProfileRecord = IndividualOwnerProfileRecord | JuristicOwnerProfileRecord

export type OwnerSort = "created_at:desc" | "created_at:asc"

export type OwnerListDefaultAddressRecord = {
	readonly id: number
	readonly addressLine: string
	readonly subdistrict: string
	readonly district: string
	readonly province: string
	readonly postalCode: string
}

type OwnerListItemBaseRecord = {
	readonly id: number
	readonly ownerCode: string
	readonly firstName: string
	readonly phoneNo: string
	readonly lineId: string | null
	readonly email: string | null
	readonly acquisitionChannel: AcquisitionChannel
	readonly createdAt: string
	readonly address: OwnerListDefaultAddressRecord | null
	readonly consents: OwnerProfileConsentsRecord
	readonly petCount: number
}

export type IndividualOwnerListItemRecord = OwnerListItemBaseRecord & {
	readonly type: "INDIVIDUAL"
	readonly prefix: IndividualOwnerPrefix
	readonly lastName: string | null
	readonly taxId: string | null
}

export type JuristicOwnerListItemRecord = OwnerListItemBaseRecord & {
	readonly type: "JURISTIC"
	readonly prefix: JuristicOwnerPrefix
	readonly lastName: null
	readonly taxId: string
}

export type OwnerListItemRecord = IndividualOwnerListItemRecord | JuristicOwnerListItemRecord

export type OwnerListFilter = {
	readonly page: number
	readonly limit: number
	readonly search: string | null
	readonly taxIdSearch: { readonly plain: string; readonly hash: string } | null
	readonly type: "INDIVIDUAL" | "JURISTIC" | null
	readonly acquisitionChannel: AcquisitionChannel | null
	readonly createdFrom: Date | null
	readonly createdTo: Date | null
	readonly sort: OwnerSort
}

export type OwnerListPageRecord = {
	readonly totalItems: number
	readonly items: readonly OwnerListItemRecord[]
}

export interface OwnerReadRepository {
	findActiveById(ctx: RequestContext, ownerId: number): Promise<Result<OwnerProfileRecord | null, RequestAbortedError | UnexpectedError>>
	listActive(ctx: RequestContext, filter: OwnerListFilter): Promise<Result<OwnerListPageRecord, RequestAbortedError | UnexpectedError>>
}
