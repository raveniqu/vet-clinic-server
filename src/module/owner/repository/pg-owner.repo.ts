import { type Transaction, sql } from "kysely"
import { ResultAsync, errAsync, okAsync } from "neverthrow"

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
import { parseSafePositiveInt8 } from "./pg-int8"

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
): ResultAsync<StoredOwnerAddresses, UnexpectedError> {
	let residential: StoredOwnerAddressRecord | null = null
	let billing: StoredOwnerAddressRecord | null = null

	for (const row of rows) {
		const idResult = parseSafePositiveInt8(row.id, "owner_addresses.id")
		if (idResult.isErr()) {
			return errAsync(idResult.error)
		}
		if (row.type !== "RESIDENTIAL" && row.type !== "BILLING") {
			return errAsync(new UnexpectedError(`Unexpected owner_addresses.type: ${row.type}`, row.type))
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

	return okAsync({ residential: residential, billing: billing })
}

function mapStoredConsents(rows: readonly { readonly type: string; readonly is_granted: boolean }[]): ResultAsync<OwnerConsentState, UnexpectedError> {
	const state = {
		privacyPolicy: false,
		marketing: false,
		appointment: false,
		media: false,
		research: false,
	}

	for (const row of rows) {
		switch (row.type) {
			case "PRIVACY_POLICY":
				state.privacyPolicy = row.is_granted
				break
			case "MARKETING":
				state.marketing = row.is_granted
				break
			case "APPOINTMENT":
				state.appointment = row.is_granted
				break
			case "MEDIA":
				state.media = row.is_granted
				break
			case "RESEARCH":
				state.research = row.is_granted
				break
			default:
				return errAsync(new UnexpectedError(`Unexpected owner_consents.type: ${row.type}`, row.type))
		}
	}

	return okAsync(state)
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

function applyAddressSlotChange(tx: Transaction<DB>, ownerId: number, idText: string, slot: OwnerAddressSlotChange): ResultAsync<void, ConflictError | UnexpectedError> {
	if (slot.kind === "noop" || slot.kind === "softDelete") {
		return okAsync(undefined)
	}
	if (slot.kind === "insert") {
		return ResultAsync.fromPromise(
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
		).map(() => undefined)
	}

	return ResultAsync.fromPromise(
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
	).map(() => undefined)
}

export class PgOwnerRepository implements OwnerRepository {
	private readonly tx: Transaction<DB>

	constructor(tx: Transaction<DB>) {
		this.tx = tx
	}

	create(_ctx: RequestContext, owner: Owner, ownerCode: string): ResultAsync<number, ConflictError | UnexpectedError> {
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

		return ResultAsync.fromPromise(insertOwner, mapOwnerWriteError)
			.andThen((row) =>
				parseSafePositiveInt8(row.id, "owners.id").match(
					(id) => okAsync(id),
					(error) => errAsync(error)
				)
			)
			.andThen((ownerId) => {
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

				return ResultAsync.fromPromise(this.tx.insertInto("owner_addresses").values(addressRows).execute(), mapOwnerWriteError).map(() => ownerId)
			})
			.andThen((ownerId) => {
				const consentRows = owner.consents.toRecords().map((consent) => ({
					owner_id: ownerId,
					type: consent.type,
					is_granted: consent.isGranted,
					consented_at: sql<Date>`NOW()`,
				}))

				return ResultAsync.fromPromise(this.tx.insertInto("owner_consents").values(consentRows).execute(), mapOwnerWriteError).map(() => ownerId)
			})
	}

	softDeleteActive(_ctx: RequestContext, ownerId: number): ResultAsync<boolean, UnexpectedError> {
		const idText = String(ownerId)

		const lockQuery = this.tx.selectFrom("owners").select("id").where("id", "=", idText).where("deleted_at", "is", null).forUpdate().executeTakeFirst()

		return ResultAsync.fromPromise(lockQuery, mapUnexpectedPgError).andThen((row) => {
			if (row === undefined) {
				return okAsync(false)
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

			return ResultAsync.fromPromise(deleteAddresses, mapUnexpectedPgError).andThen(() => {
				const deleteOwner = this.tx
					.updateTable("owners")
					.set({
						deleted_at: sql<Date>`NOW()`,
						updated_at: sql<Date>`NOW()`,
					})
					.where("id", "=", idText)
					.where("deleted_at", "is", null)
					.execute()

				return ResultAsync.fromPromise(deleteOwner, mapUnexpectedPgError).map(() => true)
			})
		})
	}

	findActiveForUpdate(_ctx: RequestContext, ownerId: number): ResultAsync<OwnerDbSnapshot | null, UnexpectedError> {
		const idText = String(ownerId)
		const ownerQuery = this.tx
			.selectFrom("owners")
			.select(["id", "type", "prefix", "first_name", "last_name", "tax_id", "tax_id_hash", "date_of_birth", "gender", "phone_no", "email", "line_id", "acquisition_channel"])
			.where("id", "=", idText)
			.where("deleted_at", "is", null)
			.forUpdate()
			.executeTakeFirst()

		return ResultAsync.fromPromise(ownerQuery, mapUnexpectedPgError).andThen((ownerRow) => {
			if (ownerRow === undefined) {
				return okAsync(null)
			}

			const parsedOwnerId = parseSafePositiveInt8(ownerRow.id, "owners.id")
			if (parsedOwnerId.isErr()) {
				return errAsync(parsedOwnerId.error)
			}
			if (ownerRow.type !== "INDIVIDUAL" && ownerRow.type !== "JURISTIC") {
				return errAsync(new UnexpectedError(`Unexpected owners.type: ${ownerRow.type}`, ownerRow.type))
			}
			if (ownerRow.type === "INDIVIDUAL" && !INDIVIDUAL_PREFIXES.has(ownerRow.prefix)) {
				return errAsync(new UnexpectedError(`Unexpected INDIVIDUAL owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
			}
			if (ownerRow.type === "JURISTIC" && !JURISTIC_PREFIXES.has(ownerRow.prefix)) {
				return errAsync(new UnexpectedError(`Unexpected JURISTIC owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
			}
			if (ownerRow.gender !== null && !GENDERS.has(ownerRow.gender)) {
				return errAsync(new UnexpectedError(`Unexpected owners.gender: ${ownerRow.gender}`, ownerRow.gender))
			}
			if (!ACQUISITION_CHANNELS.has(ownerRow.acquisition_channel)) {
				return errAsync(new UnexpectedError(`Unexpected owners.acquisition_channel: ${ownerRow.acquisition_channel}`, ownerRow.acquisition_channel))
			}

			const addressesQuery = this.tx
				.selectFrom("owner_addresses")
				.select(["id", "type", "is_default", "address_line", "subdistrict", "district", "province", "postal_code"])
				.where("owner_id", "=", idText)
				.where("deleted_at", "is", null)
				.execute()

			return ResultAsync.fromPromise(addressesQuery, mapUnexpectedPgError)
				.andThen(mapStoredAddresses)
				.andThen((addresses) => {
					const consentsQuery = this.tx
						.selectFrom("owner_consents")
						.select(["type", "is_granted"])
						.distinctOn("type")
						.where("owner_id", "=", idText)
						.orderBy("type", "asc")
						.orderBy("consented_at", "desc")
						.orderBy("id", "desc")
						.execute()

					return ResultAsync.fromPromise(consentsQuery, mapUnexpectedPgError)
						.andThen(mapStoredConsents)
						.map(
							(consents): OwnerDbSnapshot => ({
								id: parsedOwnerId.value,
								type: ownerRow.type as "INDIVIDUAL" | "JURISTIC",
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
								addresses: addresses,
								consents: consents,
							})
						)
				})
		})
	}

	applyUpdate(_ctx: RequestContext, ownerId: number, plan: OwnerUpdatePlan): ResultAsync<void, ConflictError | UnexpectedError> {
		if (!plan.hasChanges) {
			return okAsync(undefined)
		}

		const idText = String(ownerId)
		const updateOwner = this.tx.updateTable("owners").set(buildOwnerUpdateSet(plan.ownerColumns)).where("id", "=", idText).where("deleted_at", "is", null).execute()

		return ResultAsync.fromPromise(updateOwner, mapOwnerWriteError)
			.andThen(() => {
				if (plan.addresses.billing.kind !== "softDelete") {
					return okAsync(undefined)
				}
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

				return ResultAsync.fromPromise(softDeleteBilling, mapOwnerWriteError).map(() => undefined)
			})
			.andThen(() => {
				if (!plan.addresses.clearActiveDefaultFirst) {
					return okAsync(undefined)
				}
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

				return ResultAsync.fromPromise(clearDefault, mapOwnerWriteError).map(() => undefined)
			})
			.andThen(() => applyAddressSlotChange(this.tx, ownerId, idText, plan.addresses.residential))
			.andThen(() => applyAddressSlotChange(this.tx, ownerId, idText, plan.addresses.billing))
			.andThen(() => {
				if (plan.consentsToAppend.length === 0) {
					return okAsync(undefined)
				}
				const consentRows = plan.consentsToAppend.map((consent) => ({
					owner_id: ownerId,
					type: consent.type,
					is_granted: consent.isGranted,
					consented_at: sql<Date>`NOW()`,
				}))

				return ResultAsync.fromPromise(this.tx.insertInto("owner_consents").values(consentRows).execute(), mapOwnerWriteError).map(() => undefined)
			})
	}
}
