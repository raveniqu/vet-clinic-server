import type { OwnerAddressesInput } from "src/module/owner/domain/owner-addresses.vo"
import type { InitialOwnerConsentsInput } from "src/module/owner/domain/owner-consents.vo"
import type { AcquisitionChannel, IndividualOwnerPrefix, JuristicOwnerPrefix, OwnerGender } from "src/module/owner/domain/owner.domain"

export type Clock = {
	now(): Date
}

export type RandomLettersGenerator = {
	nextTwoLetters(): string
}

const UPPERCASE_ENGLISH_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const LETTER_COUNT = UPPERCASE_ENGLISH_LETTERS.length
const REJECTION_LIMIT = 256 - (256 % LETTER_COUNT)

export function createCryptoRandomLettersGenerator(): RandomLettersGenerator {
	return {
		nextTwoLetters() {
			const letters: string[] = []
			const buffer = new Uint8Array(8)
			while (letters.length < 2) {
				crypto.getRandomValues(buffer)
				for (const byte of buffer) {
					if (byte < REJECTION_LIMIT) {
						const ch = UPPERCASE_ENGLISH_LETTERS[byte % LETTER_COUNT]
						if (ch !== undefined) {
							letters.push(ch)
							if (letters.length === 2) {
								break
							}
						}
					}
				}
			}
			return letters.join("")
		},
	}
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

export function toBangkokDateParts(date: Date): {
	readonly isoDate: string
	readonly compactDate: string
	readonly yearMonth: string
	readonly monthStartIso: string
} {
	const parts = BANGKOK_DATE_FORMATTER.formatToParts(date)
	const year = parts.find((p) => p.type === "year")?.value ?? ""
	const month = parts.find((p) => p.type === "month")?.value ?? ""
	const day = parts.find((p) => p.type === "day")?.value ?? ""
	return {
		isoDate: `${year}-${month}-${day}`,
		compactDate: `${year}${month}${day}`,
		yearMonth: `${year}${month}`,
		monthStartIso: `${year}-${month}-01`,
	}
}
