import type { OwnerAddressesInput } from "src/module/owner/domain/owner-addresses.vo"
import type { InitialOwnerConsentsInput } from "src/module/owner/domain/owner-consents.vo"
import type { AcquisitionChannel, IndividualOwnerPrefix, JuristicOwnerPrefix, OwnerGender } from "src/module/owner/domain/owner.domain"

export type Clock = {
	now(): Date
}

export type OwnerCommandIndividualPayload = {
	readonly type: "INDIVIDUAL"
	readonly prefix: IndividualOwnerPrefix
	readonly firstName: string
	readonly lastName: string
	readonly taxId: string
	readonly dateOfBirth: string
	readonly gender: OwnerGender
	readonly phoneNo: string
	readonly email?: string | null
	readonly lineId?: string | null
	readonly acquisitionChannel: AcquisitionChannel
	readonly addresses: OwnerAddressesInput
	readonly consents: InitialOwnerConsentsInput
}

export type OwnerCommandJuristicPayload = {
	readonly type: "JURISTIC"
	readonly prefix: JuristicOwnerPrefix
	readonly firstName: string
	readonly taxId: string
	readonly phoneNo: string
	readonly email?: string | null
	readonly lineId?: string | null
	readonly acquisitionChannel: AcquisitionChannel
	readonly addresses: OwnerAddressesInput
	readonly consents: InitialOwnerConsentsInput
}

const BANGKOK_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
	timeZone: "Asia/Bangkok",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
})

export function toBangkokDateParts(date: Date): { readonly isoDate: string; readonly compactDate: string } {
	const parts = BANGKOK_DATE_FORMATTER.formatToParts(date)
	const year = parts.find((p) => p.type === "year")?.value ?? ""
	const month = parts.find((p) => p.type === "month")?.value ?? ""
	const day = parts.find((p) => p.type === "day")?.value ?? ""
	return {
		isoDate: `${year}-${month}-${day}`,
		compactDate: `${year}${month}${day}`,
	}
}
