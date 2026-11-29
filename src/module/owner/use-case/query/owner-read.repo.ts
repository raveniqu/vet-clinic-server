import type { ResultAsync } from "neverthrow"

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
	readonly marketing: boolean
	readonly appointment: boolean
	readonly media: boolean
	readonly research: boolean
}

type OwnerProfileBaseRecord = {
	readonly id: number
	readonly ownerCode: string
	readonly firstName: string
	readonly taxId: string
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
	readonly dateOfBirth: string | null
	readonly gender: OwnerGender | null
}

export type JuristicOwnerProfileRecord = OwnerProfileBaseRecord & {
	readonly type: "JURISTIC"
	readonly prefix: JuristicOwnerPrefix
	readonly lastName: null
	readonly dateOfBirth: null
	readonly gender: null
}

export type OwnerProfileRecord = IndividualOwnerProfileRecord | JuristicOwnerProfileRecord

export interface OwnerReadRepository {
	findActiveById(ctx: RequestContext, ownerId: number): ResultAsync<OwnerProfileRecord | null, RequestAbortedError | UnexpectedError>
}
