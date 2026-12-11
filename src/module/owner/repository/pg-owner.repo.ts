import { type Transaction, sql } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { ConflictError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { OwnerAddressSlotChange, StoredOwnerAddressRecord, StoredOwnerAddresses } from "src/module/owner/domain/owner-addresses.vo"
import type { OwnerConsentState } from "src/module/owner/domain/owner-consents.vo"
import type {
	AcquisitionChannel,
	IndividualOwnerPrefix,
	JuristicOwnerPrefix,
	Owner,
	OwnerColumnChanges,
	OwnerDbSnapshot,
	OwnerGender,
	OwnerUpdatePlan,
} from "src/module/owner/domain/owner.domain"
import type { OwnerRepository } from "src/module/owner/domain/owner.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafePositiveInt8 } from "src/shared/db/pg-int8"

const OWNER_CONFLICT_MESSAGES: Record<string, string> = {
	uniq_owners_tax_id_hash_live: "An active owner with this tax_id already exists.",
	uniq_owners_tax_id_juristic_live: "An active owner with this tax_id already exists.",
	uniq_owners_phone_no_live: "An active owner with this phone_no already exists.",
	uniq_owners_email_live: "An active owner with this email already exists.",
	uniq_owners_line_id_live: "An active owner with this line_id already exists.",
}

function mapUnexpectedPgError(error: unknown): UnexpectedError {
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

function mapOwnerWriteError(error: unknown): ConflictError | UnexpectedError {
	const mapped = mapPgError(error)
	if (mapped instanceof ConflictError && mapped.constraint !== null) {
		const message = OWNER_CONFLICT_MESSAGES[mapped.constraint]
		if (message !== undefined) {
			return new ConflictError(message, mapped.constraint)
		}
		return new UnexpectedError(mapped.message, error)
	}
	return mapUnexpectedPgError(error)
}

const INDIVIDUAL_PREFIXES = new Set<string>(["MR", "MRS", "MS"])
const JURISTIC_PREFIXES = new Set<string>(["COMMERCIAL", "NON_PROFIT", "OTHER"])
const GENDERS = new Set<string>(["MALE", "FEMALE", "OTHER"])
const ACQUISITION_CHANNELS = new Set<string>(["WALK_IN", "LINE_OA", "WEB_PORTAL", "REFERRAL", "SOCIAL_MEDIA", "CAMPAIGN"])

function mapStoredAddresses(
	rows: readonly {
		readonly id: string
		readonly type: string
		readonly is_default: boolean
		readonly address_line: string
		readonly subdistrict: string
		readonly district: string
		readonly province: string
		readonly postal_code: string
	}[]
): Result<StoredOwnerAddresses, UnexpectedError> {
	let residential: StoredOwnerAddressRecord | null = null
	let billing: StoredOwnerAddressRecord | null = null

	for (const row of rows) {
		const idResult = parseSafePositiveInt8(row.id, "owner_addresses.id")
		if (idResult.isErr()) {
			return err(idResult.error)
		}
		if (row.type !== "RESIDENTIAL" && row.type !== "BILLING") {
			return err(new UnexpectedError(`Unexpected owner_addresses.type: ${row.type}`, row.type))
		}
		const mapped: StoredOwnerAddressRecord = {
			id: idResult.value,
			type: row.type,
			isDefault: row.is_default,
			addressLine: row.address_line,
			subdistrict: row.subdistrict,
			district: row.district,
			province: row.province,
			postalCode: row.postal_code,
		}
		if (row.type === "RESIDENTIAL") {
			residential = mapped
		} else {
			billing = mapped
		}
	}

	return ok({ residential: residential, billing: billing })
}

function mapStoredConsents(rows: readonly { readonly type: string; readonly is_granted: boolean }[]): Result<OwnerConsentState, UnexpectedError> {
	const state: { privacyPolicy: boolean | null; appointment: boolean | null } = {
		privacyPolicy: null,
		appointment: null,
	}

	for (const row of rows) {
		switch (row.type) {
			case "PRIVACY_POLICY":
				state.privacyPolicy = row.is_granted
				break
			case "APPOINTMENT":
				state.appointment = row.is_granted
				break
			default:
				return err(new UnexpectedError(`Unexpected owner_consents.type: ${row.type}`, row.type))
		}
	}

	return ok(state)
}

function buildOwnerUpdateSet(columns: OwnerColumnChanges) {
	return {
		...(columns.prefix !== undefined ? { prefix: columns.prefix } : {}),
		...(columns.firstName !== undefined ? { first_name: columns.firstName } : {}),
		...(columns.lastName !== undefined ? { last_name: columns.lastName } : {}),
		...(columns.taxId !== undefined ? { tax_id: columns.taxId } : {}),
		...(columns.taxIdHash !== undefined ? { tax_id_hash: columns.taxIdHash } : {}),
		...(columns.dateOfBirth !== undefined ? { date_of_birth: columns.dateOfBirth } : {}),
		...(columns.gender !== undefined ? { gender: columns.gender } : {}),
		...(columns.phoneNo !== undefined ? { phone_no: columns.phoneNo } : {}),
		...(columns.email !== undefined ? { email: columns.email } : {}),
		...(columns.lineId !== undefined ? { line_id: columns.lineId } : {}),
		...(columns.acquisitionChannel !== undefined ? { acquisition_channel: columns.acquisitionChannel } : {}),
		updated_at: sql<Date>`NOW()`,
	}
}

async function applyAddressSlotChange(tx: Transaction<DB>, ownerId: number, idText: string, slot: OwnerAddressSlotChange): Promise<Result<void, ConflictError | UnexpectedError>> {
	if (slot.kind === "noop" || slot.kind === "softDelete") {
		return ok(undefined)
	}
	if (slot.kind === "insert") {
		const res = await ResultAsync.fromPromise(
			tx
				.insertInto("owner_addresses")
				.values({
					owner_id: ownerId,
					type: slot.record.type,
					is_default: slot.record.isDefault,
					address_line: slot.record.addressLine,
					subdistrict: slot.record.subdistrict,
					district: slot.record.district,
					province: slot.record.province,
					postal_code: slot.record.postalCode,
				})
				.execute(),
			mapOwnerWriteError
		)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(undefined)
	}

	const res = await ResultAsync.fromPromise(
		tx
			.updateTable("owner_addresses")
			.set({
				is_default: slot.record.isDefault,
				address_line: slot.record.addressLine,
				subdistrict: slot.record.subdistrict,
				district: slot.record.district,
				province: slot.record.province,
				postal_code: slot.record.postalCode,
				updated_at: sql<Date>`NOW()`,
			})
			.where("id", "=", String(slot.id))
			.where("owner_id", "=", idText)
			.where("deleted_at", "is", null)
			.execute(),
		mapOwnerWriteError
	)
	if (res.isErr()) {
		return err(res.error)
	}
	return ok(undefined)
}

export class PgOwnerRepository implements OwnerRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	async create(_ctx: RequestContext, owner: Owner, ownerCode: string): Promise<Result<number, ConflictError | UnexpectedError>> {
		const insertOwner = this.tx
			.insertInto("owners")
			.values({
				code: ownerCode,
				type: owner.type,
				prefix: owner.prefix,
				first_name: owner.firstName,
				last_name: owner.lastName,
				tax_id: owner.taxId,
				tax_id_hash: owner.taxIdHash,
				date_of_birth: owner.dateOfBirth,
				gender: owner.gender,
				phone_no: owner.phoneNo,
				email: owner.email,
				line_id: owner.lineId,
				acquisition_channel: owner.acquisitionChannel,
			})
			.returning("id")
			.executeTakeFirstOrThrow()

		const rowResult = await ResultAsync.fromPromise(insertOwner, mapOwnerWriteError)
		if (rowResult.isErr()) {
			return err(rowResult.error)
		}

		const ownerIdResult = parseSafePositiveInt8(rowResult.value.id, "owners.id")
		if (ownerIdResult.isErr()) {
			return err(ownerIdResult.error)
		}
		const ownerId = ownerIdResult.value

		const addressRows = owner.addresses.toRecords().map((addr) => ({
			owner_id: ownerId,
			type: addr.type,
			is_default: addr.isDefault,
			address_line: addr.addressLine,
			subdistrict: addr.subdistrict,
			district: addr.district,
			province: addr.province,
			postal_code: addr.postalCode,
		}))
		const addressesResult = await ResultAsync.fromPromise(this.tx.insertInto("owner_addresses").values(addressRows).execute(), mapOwnerWriteError)
		if (addressesResult.isErr()) {
			return err(addressesResult.error)
		}

		const consentRows = owner.consents.toRecords().map((consent) => ({
			owner_id: ownerId,
			type: consent.type,
			is_granted: consent.isGranted,
			consented_at: sql<Date>`NOW()`,
		}))
		const consentsResult = await ResultAsync.fromPromise(this.tx.insertInto("owner_consents").values(consentRows).execute(), mapOwnerWriteError)
		if (consentsResult.isErr()) {
			return err(consentsResult.error)
		}

		return ok(ownerId)
	}

	async softDeleteActive(_ctx: RequestContext, ownerId: number): Promise<Result<boolean, ConflictError | UnexpectedError>> {
		const idText = String(ownerId)

		const lockQuery = this.tx.selectFrom("owners").select("id").where("id", "=", idText).where("deleted_at", "is", null).forUpdate().executeTakeFirst()
		const lockResult = await ResultAsync.fromPromise(lockQuery, mapUnexpectedPgError)
		if (lockResult.isErr()) {
			return err(lockResult.error)
		}
		if (lockResult.value === undefined) {
			return ok(false)
		}

		const activePetQuery = this.tx.selectFrom("pets").select("id").where("owner_id", "=", idText).where("deleted_at", "is", null).limit(1).executeTakeFirst()
		const activePetResult = await ResultAsync.fromPromise(activePetQuery, mapUnexpectedPgError)
		if (activePetResult.isErr()) {
			return err(activePetResult.error)
		}
		if (activePetResult.value !== undefined) {
			return err(new ConflictError("Cannot delete owner with active pets.", "pets_owner_id_fkey"))
		}

		const deleteAddresses = this.tx
			.updateTable("owner_addresses")
			.set({
				is_default: false,
				deleted_at: sql<Date>`NOW()`,
				updated_at: sql<Date>`NOW()`,
			})
			.where("owner_id", "=", idText)
			.where("deleted_at", "is", null)
			.execute()
		const deleteAddressesResult = await ResultAsync.fromPromise(deleteAddresses, mapUnexpectedPgError)
		if (deleteAddressesResult.isErr()) {
			return err(deleteAddressesResult.error)
		}

		const deleteOwner = this.tx
			.updateTable("owners")
			.set({
				deleted_at: sql<Date>`NOW()`,
				updated_at: sql<Date>`NOW()`,
			})
			.where("id", "=", idText)
			.where("deleted_at", "is", null)
			.execute()
		const deleteOwnerResult = await ResultAsync.fromPromise(deleteOwner, mapUnexpectedPgError)
		if (deleteOwnerResult.isErr()) {
			return err(deleteOwnerResult.error)
		}

		return ok(true)
	}

	async findActiveForUpdate(_ctx: RequestContext, ownerId: number): Promise<Result<OwnerDbSnapshot | null, UnexpectedError>> {
		const idText = String(ownerId)
		const ownerQuery = this.tx
			.selectFrom("owners")
			.select(["id", "type", "prefix", "first_name", "last_name", "tax_id", "tax_id_hash", "date_of_birth", "gender", "phone_no", "email", "line_id", "acquisition_channel"])
			.where("id", "=", idText)
			.where("deleted_at", "is", null)
			.forUpdate()
			.executeTakeFirst()

		const ownerResult = await ResultAsync.fromPromise(ownerQuery, mapUnexpectedPgError)
		if (ownerResult.isErr()) {
			return err(ownerResult.error)
		}
		const ownerRow = ownerResult.value
		if (ownerRow === undefined) {
			return ok(null)
		}

		const parsedOwnerId = parseSafePositiveInt8(ownerRow.id, "owners.id")
		if (parsedOwnerId.isErr()) {
			return err(parsedOwnerId.error)
		}
		if (ownerRow.type !== "INDIVIDUAL" && ownerRow.type !== "JURISTIC") {
			return err(new UnexpectedError(`Unexpected owners.type: ${ownerRow.type}`, ownerRow.type))
		}
		if (ownerRow.type === "INDIVIDUAL" && !INDIVIDUAL_PREFIXES.has(ownerRow.prefix)) {
			return err(new UnexpectedError(`Unexpected INDIVIDUAL owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
		}
		if (ownerRow.type === "JURISTIC" && !JURISTIC_PREFIXES.has(ownerRow.prefix)) {
			return err(new UnexpectedError(`Unexpected JURISTIC owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
		}
		if (ownerRow.gender !== null && !GENDERS.has(ownerRow.gender)) {
			return err(new UnexpectedError(`Unexpected owners.gender: ${ownerRow.gender}`, ownerRow.gender))
		}
		if (!ACQUISITION_CHANNELS.has(ownerRow.acquisition_channel)) {
			return err(new UnexpectedError(`Unexpected owners.acquisition_channel: ${ownerRow.acquisition_channel}`, ownerRow.acquisition_channel))
		}

		const addressesQuery = this.tx
			.selectFrom("owner_addresses")
			.select(["id", "type", "is_default", "address_line", "subdistrict", "district", "province", "postal_code"])
			.where("owner_id", "=", idText)
			.where("deleted_at", "is", null)
			.execute()
		const addressesRows = await ResultAsync.fromPromise(addressesQuery, mapUnexpectedPgError)
		if (addressesRows.isErr()) {
			return err(addressesRows.error)
		}
		const addressesResult = mapStoredAddresses(addressesRows.value)
		if (addressesResult.isErr()) {
			return err(addressesResult.error)
		}

		const consentsQuery = this.tx
			.selectFrom("owner_consents")
			.select(["type", "is_granted"])
			.distinctOn("type")
			.where("owner_id", "=", idText)
			.orderBy("type", "asc")
			.orderBy("consented_at", "desc")
			.orderBy("id", "desc")
			.execute()
		const consentRows = await ResultAsync.fromPromise(consentsQuery, mapUnexpectedPgError)
		if (consentRows.isErr()) {
			return err(consentRows.error)
		}
		const consentsResult = mapStoredConsents(consentRows.value)
		if (consentsResult.isErr()) {
			return err(consentsResult.error)
		}

		return ok({
			id: parsedOwnerId.value,
			type: ownerRow.type,
			prefix: ownerRow.prefix as IndividualOwnerPrefix | JuristicOwnerPrefix,
			firstName: ownerRow.first_name,
			lastName: ownerRow.last_name,
			taxId: ownerRow.tax_id,
			taxIdHash: ownerRow.tax_id_hash,
			dateOfBirth: ownerRow.date_of_birth === null ? null : ownerRow.date_of_birth.toISOString().slice(0, 10),
			gender: ownerRow.gender as OwnerGender | null,
			phoneNo: ownerRow.phone_no,
			email: ownerRow.email,
			lineId: ownerRow.line_id,
			acquisitionChannel: ownerRow.acquisition_channel as AcquisitionChannel,
			addresses: addressesResult.value,
			consents: consentsResult.value,
		})
	}

	async applyUpdate(_ctx: RequestContext, ownerId: number, plan: OwnerUpdatePlan): Promise<Result<void, ConflictError | UnexpectedError>> {
		if (!plan.hasChanges) {
			return ok(undefined)
		}

		const idText = String(ownerId)
		const updateOwner = this.tx.updateTable("owners").set(buildOwnerUpdateSet(plan.ownerColumns)).where("id", "=", idText).where("deleted_at", "is", null).execute()
		const updateOwnerResult = await ResultAsync.fromPromise(updateOwner, mapOwnerWriteError)
		if (updateOwnerResult.isErr()) {
			return err(updateOwnerResult.error)
		}

		if (plan.addresses.billing.kind === "softDelete") {
			const softDeleteBilling = this.tx
				.updateTable("owner_addresses")
				.set({
					is_default: false,
					deleted_at: sql<Date>`NOW()`,
					updated_at: sql<Date>`NOW()`,
				})
				.where("id", "=", String(plan.addresses.billing.id))
				.where("owner_id", "=", idText)
				.where("deleted_at", "is", null)
				.execute()
			const softDeleteResult = await ResultAsync.fromPromise(softDeleteBilling, mapOwnerWriteError)
			if (softDeleteResult.isErr()) {
				return err(softDeleteResult.error)
			}
		}

		if (plan.addresses.clearActiveDefaultFirst) {
			const clearDefault = this.tx
				.updateTable("owner_addresses")
				.set({
					is_default: false,
					updated_at: sql<Date>`NOW()`,
				})
				.where("owner_id", "=", idText)
				.where("is_default", "=", true)
				.where("deleted_at", "is", null)
				.execute()
			const clearDefaultResult = await ResultAsync.fromPromise(clearDefault, mapOwnerWriteError)
			if (clearDefaultResult.isErr()) {
				return err(clearDefaultResult.error)
			}
		}

		const residentialResult = await applyAddressSlotChange(this.tx, ownerId, idText, plan.addresses.residential)
		if (residentialResult.isErr()) {
			return err(residentialResult.error)
		}

		const billingResult = await applyAddressSlotChange(this.tx, ownerId, idText, plan.addresses.billing)
		if (billingResult.isErr()) {
			return err(billingResult.error)
		}

		if (plan.consentsToAppend.length > 0) {
			const consentRows = plan.consentsToAppend.map((consent) => ({
				owner_id: ownerId,
				type: consent.type,
				is_granted: consent.isGranted,
				consented_at: sql<Date>`NOW()`,
			}))
			const consentsResult = await ResultAsync.fromPromise(this.tx.insertInto("owner_consents").values(consentRows).execute(), mapOwnerWriteError)
			if (consentsResult.isErr()) {
				return err(consentsResult.error)
			}
		}

		return ok(undefined)
	}
}
