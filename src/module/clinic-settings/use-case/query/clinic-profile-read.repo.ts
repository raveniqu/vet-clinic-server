import type { Result } from "neverthrow"

import type { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"

export type ClinicProfileRecord = {
	readonly id: number
	readonly clinicName: string
	readonly licenseNo: string | null
	readonly taxId: string | null
	readonly isVatRegistered: boolean
	readonly vatRate: number
	readonly phoneNo: string | null
	readonly lineOaId: string | null
	readonly addressLine: string | null
	readonly subdistrict: string | null
	readonly district: string | null
	readonly province: string | null
	readonly postalCode: string | null
	readonly createdAt: string
	readonly updatedAt: string
}

export interface ClinicProfileReadRepository {
	getSingleton(ctx: RequestContext): Promise<Result<ClinicProfileRecord | null, RequestAbortedError | UnexpectedError>>
}
