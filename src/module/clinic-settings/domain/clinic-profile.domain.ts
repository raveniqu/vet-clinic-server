import { type Result, err, ok } from "neverthrow"

import { DomainValidationError } from "src/core/errors"

export const DEFAULT_VAT_RATE = 7

const TAX_ID_PATTERN = /^[0-9]{13}$/
const PHONE_NO_PATTERN = /^[0-9]{9,10}$/
const POSTAL_CODE_PATTERN = /^[0-9]{5}$/

export type UpdateClinicProfileInput = {
	readonly clinicName: string
	readonly licenseNo: string | null
	readonly taxId: string | null
	readonly isVatRegistered: boolean
	readonly vatRate: number | null
	readonly phoneNo: string | null
	readonly lineOaId: string | null
	readonly addressLine: string | null
	readonly subdistrict: string | null
	readonly district: string | null
	readonly province: string | null
	readonly postalCode: string | null
}

export type NormalizedClinicProfileData = {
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
}

export type ClinicProfileDbSnapshot = NormalizedClinicProfileData & {
	readonly id: number
}

export type ClinicProfileColumnChanges = {
	clinicName?: string
	licenseNo?: string | null
	taxId?: string | null
	isVatRegistered?: boolean
	vatRate?: number
	phoneNo?: string | null
	lineOaId?: string | null
	addressLine?: string | null
	subdistrict?: string | null
	district?: string | null
	province?: string | null
	postalCode?: string | null
}

export type ClinicProfileUpdatePlan = {
	readonly hasChanges: boolean
	readonly changes: ClinicProfileColumnChanges
}

export class ClinicProfile {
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

	private constructor(snapshot: ClinicProfileDbSnapshot) {
		this.id = snapshot.id
		this.clinicName = snapshot.clinicName
		this.licenseNo = snapshot.licenseNo
		this.taxId = snapshot.taxId
		this.isVatRegistered = snapshot.isVatRegistered
		this.vatRate = snapshot.vatRate
		this.phoneNo = snapshot.phoneNo
		this.lineOaId = snapshot.lineOaId
		this.addressLine = snapshot.addressLine
		this.subdistrict = snapshot.subdistrict
		this.district = snapshot.district
		this.province = snapshot.province
		this.postalCode = snapshot.postalCode
	}

	static fromClinicProfileDb(snapshot: ClinicProfileDbSnapshot): ClinicProfile {
		return new ClinicProfile(snapshot)
	}

	static validateUpdate(input: UpdateClinicProfileInput): Result<NormalizedClinicProfileData, DomainValidationError> {
		const clinicName = input.clinicName.trim()
		if (clinicName.length === 0) {
			return err(new DomainValidationError("Field 'clinic_name' cannot be blank."))
		}
		if (clinicName.length > 150) {
			return err(new DomainValidationError("Field 'clinic_name' must be at most 150 characters."))
		}

		const licenseNo = normalizeNullableText(input.licenseNo, "license_no", 100)
		if (licenseNo.isErr()) {
			return err(licenseNo.error)
		}

		const lineOaId = normalizeNullableText(input.lineOaId, "line_oa_id", 100)
		if (lineOaId.isErr()) {
			return err(lineOaId.error)
		}

		const addressLine = normalizeNullableText(input.addressLine, "address_line", 255)
		if (addressLine.isErr()) {
			return err(addressLine.error)
		}

		const subdistrict = normalizeNullableText(input.subdistrict, "subdistrict", 100)
		if (subdistrict.isErr()) {
			return err(subdistrict.error)
		}

		const district = normalizeNullableText(input.district, "district", 100)
		if (district.isErr()) {
			return err(district.error)
		}

		const province = normalizeNullableText(input.province, "province", 100)
		if (province.isErr()) {
			return err(province.error)
		}

		const taxId = normalizeNullablePattern(input.taxId, "tax_id", TAX_ID_PATTERN, "exact 13 digits")
		if (taxId.isErr()) {
			return err(taxId.error)
		}

		const phoneNo = normalizeNullablePattern(input.phoneNo, "phone_no", PHONE_NO_PATTERN, "9 to 10 digits")
		if (phoneNo.isErr()) {
			return err(phoneNo.error)
		}

		const postalCode = normalizeNullablePattern(input.postalCode, "postal_code", POSTAL_CODE_PATTERN, "exact 5 digits")
		if (postalCode.isErr()) {
			return err(postalCode.error)
		}

		const vatRate = validateAndNormalizeVatRate(input.isVatRegistered, input.vatRate)
		if (vatRate.isErr()) {
			return err(vatRate.error)
		}

		return ok({
			clinicName: clinicName,
			licenseNo: licenseNo.value,
			taxId: taxId.value,
			isVatRegistered: input.isVatRegistered,
			vatRate: vatRate.value,
			phoneNo: phoneNo.value,
			lineOaId: lineOaId.value,
			addressLine: addressLine.value,
			subdistrict: subdistrict.value,
			district: district.value,
			province: province.value,
			postalCode: postalCode.value,
		})
	}

	planUpdate(next: NormalizedClinicProfileData): ClinicProfileUpdatePlan {
		const changes: ClinicProfileColumnChanges = {}

		if (next.clinicName !== this.clinicName) {
			changes.clinicName = next.clinicName
		}
		if (next.licenseNo !== this.licenseNo) {
			changes.licenseNo = next.licenseNo
		}
		if (next.taxId !== this.taxId) {
			changes.taxId = next.taxId
		}
		if (next.isVatRegistered !== this.isVatRegistered) {
			changes.isVatRegistered = next.isVatRegistered
		}
		if (!areRatesEqual(next.vatRate, this.vatRate)) {
			changes.vatRate = next.vatRate
		}
		if (next.phoneNo !== this.phoneNo) {
			changes.phoneNo = next.phoneNo
		}
		if (next.lineOaId !== this.lineOaId) {
			changes.lineOaId = next.lineOaId
		}
		if (next.addressLine !== this.addressLine) {
			changes.addressLine = next.addressLine
		}
		if (next.subdistrict !== this.subdistrict) {
			changes.subdistrict = next.subdistrict
		}
		if (next.district !== this.district) {
			changes.district = next.district
		}
		if (next.province !== this.province) {
			changes.province = next.province
		}
		if (next.postalCode !== this.postalCode) {
			changes.postalCode = next.postalCode
		}

		return {
			hasChanges: Object.keys(changes).length > 0,
			changes: changes,
		}
	}
}

function trimNullable(value: string | null): string | null {
	if (value === null) {
		return null
	}
	const trimmed = value.trim()
	return trimmed.length === 0 ? null : trimmed
}

function normalizeNullableText(value: string | null, fieldName: string, maxLength: number): Result<string | null, DomainValidationError> {
	const trimmed = trimNullable(value)
	if (trimmed === null) {
		return ok(null)
	}
	if (trimmed.length > maxLength) {
		return err(new DomainValidationError(`Field '${fieldName}' must be at most ${maxLength} characters.`))
	}
	return ok(trimmed)
}

function normalizeNullablePattern(value: string | null, fieldName: string, pattern: RegExp, description: string): Result<string | null, DomainValidationError> {
	const trimmed = trimNullable(value)
	if (trimmed === null) {
		return ok(null)
	}
	if (!pattern.test(trimmed)) {
		return err(new DomainValidationError(`Field '${fieldName}' must be ${description}.`))
	}
	return ok(trimmed)
}

function validateAndNormalizeVatRate(isVatRegistered: boolean, vatRate: number | null): Result<number, DomainValidationError> {
	if (vatRate === null) {
		if (isVatRegistered) {
			return err(new DomainValidationError("Field 'vat_rate' is required when 'is_vat_registered' is true."))
		}
		return ok(DEFAULT_VAT_RATE)
	}

	if (!Number.isFinite(vatRate) || vatRate < 0 || vatRate > 100) {
		return err(new DomainValidationError("Field 'vat_rate' must be between 0 and 100."))
	}
	if (Number(vatRate.toFixed(2)) !== vatRate) {
		return err(new DomainValidationError("Field 'vat_rate' must have at most 2 decimal places."))
	}

	if (!isVatRegistered) {
		return ok(DEFAULT_VAT_RATE)
	}

	return ok(vatRate === 0 ? 0 : vatRate)
}

function areRatesEqual(a: number, b: number): boolean {
	return Math.round(a * 100) === Math.round(b * 100)
}
