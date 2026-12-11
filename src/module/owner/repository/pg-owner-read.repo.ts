import type { ExpressionBuilder, ExpressionWrapper, Kysely, SqlBool } from "kysely"
import { type Result, ResultAsync, err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError, mapPgError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { AcquisitionChannel, IndividualOwnerPrefix, JuristicOwnerPrefix, OwnerGender } from "src/module/owner/domain/owner.domain"
import type {
	OwnerListDefaultAddressRecord,
	OwnerListFilter,
	OwnerListItemRecord,
	OwnerListPageRecord,
	OwnerProfileAddressRecord,
	OwnerProfileAddressesRecord,
	OwnerProfileConsentsRecord,
	OwnerProfileRecord,
	OwnerReadRepository,
} from "src/module/owner/use-case/query/owner-read.repo"
import type { DB } from "src/shared/db/generated/db"
import { parseSafeNonNegativeInt8, parseSafePositiveInt8 } from "src/shared/db/pg-int8"

const INDIVIDUAL_PREFIXES = new Set<string>(["MR", "MRS", "MS"])
const JURISTIC_PREFIXES = new Set<string>(["COMMERCIAL", "NON_PROFIT", "OTHER"])
const GENDERS = new Set<string>(["MALE", "FEMALE", "OTHER"])
const ACQUISITION_CHANNELS = new Set<string>(["WALK_IN", "LINE_OA", "WEB_PORTAL", "REFERRAL", "SOCIAL_MEDIA", "CAMPAIGN"])

function isIndividualPrefix(value: string): value is IndividualOwnerPrefix {
	return INDIVIDUAL_PREFIXES.has(value)
}

function isJuristicPrefix(value: string): value is JuristicOwnerPrefix {
	return JURISTIC_PREFIXES.has(value)
}

function isOwnerGender(value: string): value is OwnerGender {
	return GENDERS.has(value)
}

function isAcquisitionChannel(value: string): value is AcquisitionChannel {
	return ACQUISITION_CHANNELS.has(value)
}

function mapOwnerReadError(error: unknown, signal: AbortSignal): RequestAbortedError | UnexpectedError {
	if (signal.aborted) {
		return new RequestAbortedError("Request aborted", error)
	}
	const mapped = mapPgError(error)
	return mapped instanceof UnexpectedError ? mapped : new UnexpectedError(mapped.message, error)
}

type AddressRow = {
	readonly id: string
	readonly type: string
	readonly is_default: boolean
	readonly address_line: string
	readonly subdistrict: string
	readonly district: string
	readonly province: string
	readonly postal_code: string
}

function mapAddresses(rows: readonly AddressRow[]): Result<OwnerProfileAddressesRecord, UnexpectedError> {
	let residential: OwnerProfileAddressRecord | null = null
	let billing: OwnerProfileAddressRecord | null = null

	for (const row of rows) {
		const idResult = parseSafePositiveInt8(row.id, "owner_addresses.id")
		if (idResult.isErr()) {
			return err(idResult.error)
		}

		const mapped: OwnerProfileAddressRecord = {
			id: idResult.value,
			isDefault: row.is_default,
			addressLine: row.address_line,
			subdistrict: row.subdistrict,
			district: row.district,
			province: row.province,
			postalCode: row.postal_code,
		}

		if (row.type === "RESIDENTIAL") {
			residential = mapped
		} else if (row.type === "BILLING") {
			billing = mapped
		} else {
			return err(new UnexpectedError(`Unexpected owner_addresses.type: ${row.type}`, row.type))
		}
	}

	return ok({ residential: residential, billing: billing })
}

type ConsentRow = {
	readonly type: string
	readonly is_granted: boolean
}

const DEFAULT_CONSENTS: OwnerProfileConsentsRecord = {
	privacyPolicy: false,
	appointment: false,
}

const SORT_DIRECTION_MAP = {
	"created_at:desc": "desc",
	"created_at:asc": "asc",
} as const

function escapeIlikePattern(value: string): string {
	return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")
}

function buildListFilterExpression(eb: ExpressionBuilder<DB, "owners">, filter: OwnerListFilter): ExpressionWrapper<DB, "owners", SqlBool> {
	const conditions: ExpressionWrapper<DB, "owners", SqlBool>[] = [eb("owners.deleted_at", "is", null)]

	if (filter.type !== null) {
		conditions.push(eb("owners.type", "=", filter.type))
	}
	if (filter.acquisitionChannel !== null) {
		conditions.push(eb("owners.acquisition_channel", "=", filter.acquisitionChannel))
	}
	if (filter.createdFrom !== null) {
		conditions.push(eb("owners.created_at", ">=", filter.createdFrom))
	}
	if (filter.createdTo !== null) {
		conditions.push(eb("owners.created_at", "<=", filter.createdTo))
	}
	if (filter.search !== null) {
		const ilikePattern = `%${escapeIlikePattern(filter.search)}%`
		const searchConditions: ExpressionWrapper<DB, "owners", SqlBool>[] = [
			eb("owners.code", "ilike", ilikePattern),
			eb("owners.first_name", "ilike", ilikePattern),
			eb("owners.phone_no", "ilike", ilikePattern),
		]
		if (filter.taxIdSearch !== null) {
			searchConditions.push(eb("owners.tax_id_hash", "=", filter.taxIdSearch.hash))
			searchConditions.push(eb.and([eb("owners.type", "=", "JURISTIC"), eb("owners.tax_id", "=", filter.taxIdSearch.plain)]))
		}
		conditions.push(eb.or(searchConditions))
	}

	return eb.and(conditions)
}

function mapOwnerBaseFields(
	row: {
		readonly code: string
		readonly first_name: string
		readonly phone_no: string
		readonly email: string | null
		readonly line_id: string | null
		readonly created_at: Date
	},
	parsedOwnerId: number,
	acquisitionChannel: AcquisitionChannel,
	consents: OwnerProfileConsentsRecord
) {
	return {
		id: parsedOwnerId,
		ownerCode: row.code,
		firstName: row.first_name,
		phoneNo: row.phone_no,
		email: row.email,
		lineId: row.line_id,
		acquisitionChannel: acquisitionChannel,
		consents: consents,
		createdAt: row.created_at.toISOString(),
	}
}

function mapDefaultAddressRow(row: {
	readonly address_id: string | null
	readonly address_line: string | null
	readonly address_subdistrict: string | null
	readonly address_district: string | null
	readonly address_province: string | null
	readonly address_postal_code: string | null
}): Result<OwnerListDefaultAddressRecord | null, UnexpectedError> {
	if (row.address_id === null) {
		return ok(null)
	}

	const addressIdResult = parseSafePositiveInt8(row.address_id, "owner_addresses.id")
	if (addressIdResult.isErr()) {
		return err(addressIdResult.error)
	}

	if (row.address_line === null || row.address_subdistrict === null || row.address_district === null || row.address_province === null || row.address_postal_code === null) {
		return err(new UnexpectedError("Incomplete default owner_addresses row", row.address_id))
	}

	return ok({
		id: addressIdResult.value,
		addressLine: row.address_line,
		subdistrict: row.address_subdistrict,
		district: row.address_district,
		province: row.address_province,
		postalCode: row.address_postal_code,
	})
}

function mapConsents(rows: readonly ConsentRow[]): Result<OwnerProfileConsentsRecord, UnexpectedError> {
	let privacyPolicy = false
	let appointment = false

	for (const row of rows) {
		switch (row.type) {
			case "PRIVACY_POLICY":
				privacyPolicy = row.is_granted
				break
			case "APPOINTMENT":
				appointment = row.is_granted
				break
			default:
				return err(new UnexpectedError(`Unexpected owner_consents.type: ${row.type}`, row.type))
		}
	}

	return ok({
		privacyPolicy: privacyPolicy,
		appointment: appointment,
	})
}

export class PgOwnerReadRepository implements OwnerReadRepository {
	private readonly roDb: Kysely<DB>

	constructor(roDb: Kysely<DB>) {
		this.roDb = roDb
	}

	async findActiveById(ctx: RequestContext, ownerId: number): Promise<Result<OwnerProfileRecord | null, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const idText = String(ownerId)
		const mapError = (error: unknown) => mapOwnerReadError(error, ctx.signal)

		const ownerQuery = this.roDb
			.selectFrom("owners")
			.select([
				"id",
				"code",
				"type",
				"prefix",
				"first_name",
				"last_name",
				"tax_id",
				"date_of_birth",
				"gender",
				"phone_no",
				"email",
				"line_id",
				"acquisition_channel",
				"created_at",
				"updated_at",
			])
			.where("id", "=", idText)
			.where("deleted_at", "is", null)
			.executeTakeFirst({ signal: ctx.signal })

		const ownerRowResult = await ResultAsync.fromPromise(ownerQuery, mapError)
		if (ownerRowResult.isErr()) {
			return err(ownerRowResult.error)
		}
		const ownerRow = ownerRowResult.value
		if (ownerRow === undefined) {
			return ok(null)
		}

		const parsedOwnerId = parseSafePositiveInt8(ownerRow.id, "owners.id")
		if (parsedOwnerId.isErr()) {
			return err(parsedOwnerId.error)
		}

		if (!isAcquisitionChannel(ownerRow.acquisition_channel)) {
			return err(new UnexpectedError(`Unexpected owners.acquisition_channel: ${ownerRow.acquisition_channel}`, ownerRow.acquisition_channel))
		}
		const acquisitionChannel = ownerRow.acquisition_channel

		const addressesQuery = this.roDb
			.selectFrom("owner_addresses")
			.select(["id", "type", "is_default", "address_line", "subdistrict", "district", "province", "postal_code"])
			.where("owner_id", "=", idText)
			.where("deleted_at", "is", null)
			.execute({ signal: ctx.signal })
		const addressesRowsResult = await ResultAsync.fromPromise(addressesQuery, mapError)
		if (addressesRowsResult.isErr()) {
			return err(addressesRowsResult.error)
		}
		const addressesResult = mapAddresses(addressesRowsResult.value)
		if (addressesResult.isErr()) {
			return err(addressesResult.error)
		}

		const consentsQuery = this.roDb
			.selectFrom("owner_consents")
			.select(["type", "is_granted"])
			.distinctOn("type")
			.where("owner_id", "=", idText)
			.orderBy("type", "asc")
			.orderBy("consented_at", "desc")
			.orderBy("id", "desc")
			.execute({ signal: ctx.signal })
		const consentRowsResult = await ResultAsync.fromPromise(consentsQuery, mapError)
		if (consentRowsResult.isErr()) {
			return err(consentRowsResult.error)
		}
		const consentsResult = mapConsents(consentRowsResult.value)
		if (consentsResult.isErr()) {
			return err(consentsResult.error)
		}

		const base = {
			id: parsedOwnerId.value,
			ownerCode: ownerRow.code,
			firstName: ownerRow.first_name,
			phoneNo: ownerRow.phone_no,
			email: ownerRow.email,
			lineId: ownerRow.line_id,
			acquisitionChannel: acquisitionChannel,
			addresses: addressesResult.value,
			consents: consentsResult.value,
			createdAt: ownerRow.created_at.toISOString(),
			updatedAt: ownerRow.updated_at.toISOString(),
		}

		if (ownerRow.type === "INDIVIDUAL") {
			if (!isIndividualPrefix(ownerRow.prefix)) {
				return err(new UnexpectedError(`Unexpected INDIVIDUAL owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
			}
			if (ownerRow.gender !== null && !isOwnerGender(ownerRow.gender)) {
				return err(new UnexpectedError(`Unexpected owners.gender: ${ownerRow.gender}`, ownerRow.gender))
			}
			return ok<OwnerProfileRecord>({
				...base,
				type: "INDIVIDUAL",
				prefix: ownerRow.prefix,
				lastName: ownerRow.last_name,
				taxId: ownerRow.tax_id,
				dateOfBirth: ownerRow.date_of_birth === null ? null : ownerRow.date_of_birth.toISOString().slice(0, 10),
				gender: ownerRow.gender,
			})
		}

		if (ownerRow.type === "JURISTIC") {
			if (!isJuristicPrefix(ownerRow.prefix)) {
				return err(new UnexpectedError(`Unexpected JURISTIC owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
			}
			if (ownerRow.tax_id === null) {
				return err(new UnexpectedError("Unexpected null tax_id for JURISTIC owner", ownerRow.id))
			}
			return ok<OwnerProfileRecord>({
				...base,
				type: "JURISTIC",
				prefix: ownerRow.prefix,
				lastName: null,
				taxId: ownerRow.tax_id,
				dateOfBirth: null,
				gender: null,
			})
		}

		return err(new UnexpectedError(`Unexpected owners.type: ${ownerRow.type}`, ownerRow.type))
	}

	async listActive(ctx: RequestContext, filter: OwnerListFilter): Promise<Result<OwnerListPageRecord, RequestAbortedError | UnexpectedError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const mapError = (error: unknown) => mapOwnerReadError(error, ctx.signal)
		const countQuery = this.roDb
			.selectFrom("owners")
			.select((eb) => eb.fn.countAll<string>().as("total"))
			.where((eb) => buildListFilterExpression(eb, filter))
			.executeTakeFirstOrThrow({
				signal: ctx.signal,
			})

		const countRowResult = await ResultAsync.fromPromise(countQuery, mapError)
		if (countRowResult.isErr()) {
			return err(countRowResult.error)
		}

		const totalResult = parseSafeNonNegativeInt8(countRowResult.value.total, "owners.count")
		if (totalResult.isErr()) {
			return err(totalResult.error)
		}

		const totalItems = totalResult.value
		const offsetBigInt = BigInt(filter.page - 1) * BigInt(filter.limit)
		if (totalItems === 0 || offsetBigInt >= BigInt(totalItems)) {
			return ok({ totalItems: totalItems, items: [] })
		}

		const sortDirection = SORT_DIRECTION_MAP[filter.sort]
		const pageQuery = this.roDb
			.selectFrom("owners")
			.leftJoin("owner_addresses", (join) =>
				join.onRef("owner_addresses.owner_id", "=", "owners.id").on("owner_addresses.is_default", "=", true).on("owner_addresses.deleted_at", "is", null)
			)
			.select([
				"owners.id as id",
				"owners.code as code",
				"owners.type as type",
				"owners.prefix as prefix",
				"owners.first_name as first_name",
				"owners.last_name as last_name",
				"owners.tax_id as tax_id",
				"owners.phone_no as phone_no",
				"owners.email as email",
				"owners.line_id as line_id",
				"owners.acquisition_channel as acquisition_channel",
				"owners.created_at as created_at",
				"owner_addresses.id as address_id",
				"owner_addresses.address_line as address_line",
				"owner_addresses.subdistrict as address_subdistrict",
				"owner_addresses.district as address_district",
				"owner_addresses.province as address_province",
				"owner_addresses.postal_code as address_postal_code",
			])
			.where((eb) => buildListFilterExpression(eb, filter))
			.orderBy("owners.created_at", sortDirection)
			.orderBy("owners.id", sortDirection)
			.limit(filter.limit)
			.offset(Number(offsetBigInt))
			.execute({ signal: ctx.signal })

		const ownerRowsResult = await ResultAsync.fromPromise(pageQuery, mapError)
		if (ownerRowsResult.isErr()) {
			return err(ownerRowsResult.error)
		}
		const ownerRows = ownerRowsResult.value
		if (ownerRows.length === 0) {
			return ok({ totalItems: totalItems, items: [] })
		}

		const ownerIdTexts = ownerRows.map((row) => row.id)
		const consentsQuery = this.roDb
			.selectFrom("owner_consents")
			.select(["owner_id", "type", "is_granted"])
			.distinctOn(["owner_id", "type"])
			.where("owner_id", "in", ownerIdTexts)
			.orderBy("owner_id", "asc")
			.orderBy("type", "asc")
			.orderBy("consented_at", "desc")
			.orderBy("id", "desc")
			.execute({ signal: ctx.signal })

		const consentRowsResult = await ResultAsync.fromPromise(consentsQuery, mapError)
		if (consentRowsResult.isErr()) {
			return err(consentRowsResult.error)
		}

		const consentsByOwnerId = new Map<string, ConsentRow[]>()
		for (const consentRow of consentRowsResult.value) {
			const list = consentsByOwnerId.get(consentRow.owner_id)
			if (list === undefined) {
				consentsByOwnerId.set(consentRow.owner_id, [{ type: consentRow.type, is_granted: consentRow.is_granted }])
			} else {
				list.push({ type: consentRow.type, is_granted: consentRow.is_granted })
			}
		}

		const petCountsQuery = this.roDb
			.selectFrom("pets")
			.select(["owner_id", (eb) => eb.fn.countAll<string>().as("total")])
			.where("owner_id", "in", ownerIdTexts)
			.where("deleted_at", "is", null)
			.groupBy("owner_id")
			.execute({ signal: ctx.signal })

		const petCountRowsResult = await ResultAsync.fromPromise(petCountsQuery, mapError)
		if (petCountRowsResult.isErr()) {
			return err(petCountRowsResult.error)
		}

		const petCountByOwnerId = new Map<string, number>()
		for (const petCountRow of petCountRowsResult.value) {
			const parsedCount = parseSafeNonNegativeInt8(petCountRow.total, "pets.count")
			if (parsedCount.isErr()) {
				return err(parsedCount.error)
			}
			petCountByOwnerId.set(petCountRow.owner_id, parsedCount.value)
		}

		const items: OwnerListItemRecord[] = []
		for (const ownerRow of ownerRows) {
			const parsedOwnerId = parseSafePositiveInt8(ownerRow.id, "owners.id")
			if (parsedOwnerId.isErr()) {
				return err(parsedOwnerId.error)
			}
			if (!isAcquisitionChannel(ownerRow.acquisition_channel)) {
				return err(new UnexpectedError(`Unexpected owners.acquisition_channel: ${ownerRow.acquisition_channel}`, ownerRow.acquisition_channel))
			}

			const ownerConsentRows = consentsByOwnerId.get(ownerRow.id)
			let consents = DEFAULT_CONSENTS
			if (ownerConsentRows !== undefined) {
				const consentsResult = mapConsents(ownerConsentRows)
				if (consentsResult.isErr()) {
					return err(consentsResult.error)
				}
				consents = consentsResult.value
			}

			const addressResult = mapDefaultAddressRow(ownerRow)
			if (addressResult.isErr()) {
				return err(addressResult.error)
			}

			const base = {
				...mapOwnerBaseFields(ownerRow, parsedOwnerId.value, ownerRow.acquisition_channel, consents),
				address: addressResult.value,
				petCount: petCountByOwnerId.get(ownerRow.id) ?? 0,
			}

			if (ownerRow.type === "INDIVIDUAL") {
				if (!isIndividualPrefix(ownerRow.prefix)) {
					return err(new UnexpectedError(`Unexpected INDIVIDUAL owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
				}
				items.push({
					...base,
					type: "INDIVIDUAL",
					prefix: ownerRow.prefix,
					lastName: ownerRow.last_name,
					taxId: ownerRow.tax_id,
				})
			} else if (ownerRow.type === "JURISTIC") {
				if (!isJuristicPrefix(ownerRow.prefix)) {
					return err(new UnexpectedError(`Unexpected JURISTIC owners.prefix: ${ownerRow.prefix}`, ownerRow.prefix))
				}
				if (ownerRow.tax_id === null) {
					return err(new UnexpectedError("Unexpected null tax_id for JURISTIC owner", ownerRow.id))
				}
				items.push({
					...base,
					type: "JURISTIC",
					prefix: ownerRow.prefix,
					lastName: null,
					taxId: ownerRow.tax_id,
				})
			} else {
				return err(new UnexpectedError(`Unexpected owners.type: ${ownerRow.type}`, ownerRow.type))
			}
		}

		return ok({ totalItems: totalItems, items: items })
	}
}
