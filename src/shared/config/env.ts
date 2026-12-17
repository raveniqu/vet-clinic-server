import { type Static, Type } from "@sinclair/typebox"
import { Value } from "@sinclair/typebox/value"
import { Result } from "neverthrow"
import type { StaffRole } from "src/core/request-context"

const EnvSchema = Type.Object({
	NODE_ENV: Type.Union([Type.Literal("development"), Type.Literal("test"), Type.Literal("production")], { default: "development" }),
	PORT: Type.Number({ default: 3000, minimum: 1, maximum: 65535 }),
	LOG_LEVEL: Type.Union([Type.Literal("debug"), Type.Literal("info"), Type.Literal("warning"), Type.Literal("error")], { default: "info" }),
	CORS_ORIGINS: Type.String({ default: "http://localhost:5173" }),
	DATABASE_RW_URL: Type.String({ minLength: 1 }),
	DATABASE_RO_URL: Type.Optional(Type.String({ minLength: 1 })),
	DATABASE_RW_MAX_POOL: Type.Number({ default: 1, minimum: 1 }),
	DATABASE_RO_MAX_POOL: Type.Number({ default: 1, minimum: 1 }),
	DATABASE_CONNECT_TIMEOUT_SECONDS: Type.Number({ default: 10, minimum: 1 }),
	DATABASE_RW_STATEMENT_TIMEOUT_MS: Type.Number({ default: 10000, minimum: 100 }),
	DATABASE_RO_STATEMENT_TIMEOUT_MS: Type.Number({ default: 5000, minimum: 100 }),
	DATABASE_PREPARE: Type.Boolean({ default: true }),
	TAX_ID_ENCRYPTION_KEY: Type.String({ minLength: 1 }),
	TAX_ID_HMAC_KEY: Type.String({ minLength: 1 }),
	AUTH_ENFORCE: Type.Boolean({ default: false }),
	COOKIE_DOMAIN: Type.Optional(Type.String()),
	AUTH_USERS_BASE64: Type.String({ minLength: 1 }),
})

const PresetStaffUserRawSchema = Type.Object(
	{
		id: Type.Integer({ minimum: 1 }),
		username: Type.String({ minLength: 1 }),
		full_name: Type.String({ minLength: 1 }),
		role: Type.Union([Type.Literal("ADMIN"), Type.Literal("RECEPTIONIST")]),
		password_hash: Type.String({ minLength: 1 }),
	},
	{ additionalProperties: false }
)

const PresetStaffUsersRawSchema = Type.Array(PresetStaffUserRawSchema, { minItems: 1 })

const STRICT_HEX_PATTERN = /^(?:[0-9a-fA-F]{2})+$/
const STRICT_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/
const COOKIE_DOMAIN_PATTERN = /^\.?[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/
// Enforce full PHC format + Bun default params (m=65536,t=2,p=1) to preserve constant-time dummy verify parity.
const ARGON2ID_PHC_PATTERN = /^\$argon2id\$v=19\$m=65536,t=2,p=1\$[A-Za-z0-9+/]{16,}={0,2}\$[A-Za-z0-9+/]{16,}={0,2}$/
const MAX_USERNAME_LENGTH = 128

export type PresetStaffUserConfig = {
	readonly id: number
	readonly username: string
	readonly fullName: string
	readonly role: StaffRole
	readonly passwordHash: string
}

function decodeStrictHexKey(raw: string, varName: string): Uint8Array {
	if (!STRICT_HEX_PATTERN.test(raw)) {
		throw new Error(`Invalid environment configuration: /${varName}: must be valid even-length hex`)
	}
	return new Uint8Array(Buffer.from(raw, "hex"))
}

const parseUrlResult = Result.fromThrowable(
	(raw: string) => new URL(raw),
	() => null
)

function parseCorsOrigins(raw: string): string[] {
	const origins = raw
		.split(",")
		.map((o) => o.trim())
		.filter((o) => o.length > 0)

	if (origins.length === 0) {
		throw new Error("Invalid environment configuration: /CORS_ORIGINS: must contain at least one origin")
	}

	for (const origin of origins) {
		if (origin.includes("*")) {
			throw new Error("Invalid environment configuration: /CORS_ORIGINS: wildcard origins are not allowed")
		}

		const parsed = parseUrlResult(origin)
		if (parsed.isErr()) {
			throw new Error(`Invalid environment configuration: /CORS_ORIGINS: invalid origin URL "${origin}"`)
		}

		const url = parsed.value
		if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin !== origin) {
			throw new Error(`Invalid environment configuration: /CORS_ORIGINS: invalid origin "${origin}"`)
		}
	}

	return origins
}

function parseCookieDomain(nodeEnv: Static<typeof EnvSchema>["NODE_ENV"], raw: string | undefined): string | null {
	if (nodeEnv !== "production") {
		return null
	}

	const trimmed = (raw ?? "").trim()
	if (trimmed.length === 0) {
		throw new Error("Invalid environment configuration: /COOKIE_DOMAIN: required when NODE_ENV=production")
	}

	if (!COOKIE_DOMAIN_PATTERN.test(trimmed)) {
		throw new Error("Invalid environment configuration: /COOKIE_DOMAIN: invalid domain format")
	}

	return trimmed
}

const parseJsonResult = Result.fromThrowable(
	(text: string) => JSON.parse(text) as unknown,
	() => null
)

function parseAuthUsersBase64(raw: string): PresetStaffUserConfig[] {
	if (raw.length % 4 !== 0 || !STRICT_BASE64_PATTERN.test(raw)) {
		throw new Error("Invalid environment configuration: /AUTH_USERS_BASE64: must be valid base64 without whitespace")
	}

	const decoded = Buffer.from(raw, "base64").toString("utf8")
	const jsonResult = parseJsonResult(decoded)
	if (jsonResult.isErr()) {
		throw new Error("Invalid environment configuration: /AUTH_USERS_BASE64: decoded value is not valid JSON")
	}

	const parsedJson = jsonResult.value
	if (!Value.Check(PresetStaffUsersRawSchema, parsedJson)) {
		throw new Error("Invalid environment configuration: /AUTH_USERS_BASE64: must be a non-empty array of valid staff user objects")
	}

	const seenIds = new Set<number>()
	const seenUsernames = new Set<string>()
	const users: PresetStaffUserConfig[] = []

	for (const entry of parsedJson) {
		if (!Number.isSafeInteger(entry.id) || entry.id < 1) {
			throw new Error("Invalid environment configuration: /AUTH_USERS_BASE64: user id must be a positive safe integer")
		}
		if (seenIds.has(entry.id)) {
			throw new Error(`Invalid environment configuration: /AUTH_USERS_BASE64: duplicate user id ${entry.id}`)
		}
		seenIds.add(entry.id)

		const normalizedUsername = entry.username.trim().toLowerCase()
		if (normalizedUsername.length === 0 || normalizedUsername.length > MAX_USERNAME_LENGTH) {
			throw new Error(`Invalid environment configuration: /AUTH_USERS_BASE64: user id ${entry.id} username must be 1..${MAX_USERNAME_LENGTH} characters`)
		}
		if (seenUsernames.has(normalizedUsername)) {
			throw new Error(`Invalid environment configuration: /AUTH_USERS_BASE64: duplicate username "${normalizedUsername}"`)
		}
		seenUsernames.add(normalizedUsername)

		const trimmedFullName = entry.full_name.trim()
		if (trimmedFullName.length === 0) {
			throw new Error(`Invalid environment configuration: /AUTH_USERS_BASE64: user id ${entry.id} has empty full_name`)
		}

		if (!ARGON2ID_PHC_PATTERN.test(entry.password_hash)) {
			throw new Error(
				`Invalid environment configuration: /AUTH_USERS_BASE64: user id ${entry.id} password_hash must be valid Argon2id PHC ($argon2id$v=19$m=65536,t=2,p=1$...)`
			)
		}

		users.push({
			id: entry.id,
			username: normalizedUsername,
			fullName: trimmedFullName,
			role: entry.role,
			passwordHash: entry.password_hash,
		})
	}

	return users
}

export type AppEnvConfig = {
	readonly NODE_ENV: Static<typeof EnvSchema>["NODE_ENV"]
	readonly PORT: number
	readonly LOG_LEVEL: Static<typeof EnvSchema>["LOG_LEVEL"]
	readonly CORS_ORIGINS: string[]
	readonly DATABASE_RW_URL: string
	readonly DATABASE_RO_URL: string
	readonly DATABASE_RW_MAX_POOL: number
	readonly DATABASE_RO_MAX_POOL: number
	readonly DATABASE_CONNECT_TIMEOUT_SECONDS: number
	readonly DATABASE_RW_STATEMENT_TIMEOUT_MS: number
	readonly DATABASE_RO_STATEMENT_TIMEOUT_MS: number
	readonly DATABASE_PREPARE: boolean
	readonly TAX_ID_ENCRYPTION_KEY: Uint8Array
	readonly TAX_ID_HMAC_KEY: Uint8Array
	readonly AUTH_ENFORCE: boolean
	readonly COOKIE_DOMAIN: string | null
	readonly AUTH_USERS: readonly PresetStaffUserConfig[]
}

export function loadConfig(raw: Record<string, string | undefined>): Readonly<AppEnvConfig> {
	const coerced = Value.Convert(EnvSchema, Value.Default(EnvSchema, { ...raw }))
	if (!Value.Check(EnvSchema, coerced)) {
		const errors = [...Value.Errors(EnvSchema, coerced)].map((e) => `${e.path}: ${e.message}`).join("; ")
		throw new Error(`Invalid environment configuration: ${errors}`)
	}
	const parsed = coerced as Static<typeof EnvSchema>
	const origins = parseCorsOrigins(parsed.CORS_ORIGINS)
	const cookieDomain = parseCookieDomain(parsed.NODE_ENV, parsed.COOKIE_DOMAIN)
	const authUsers = parseAuthUsersBase64(parsed.AUTH_USERS_BASE64)

	const taxIdEncryptionKey = decodeStrictHexKey(parsed.TAX_ID_ENCRYPTION_KEY, "TAX_ID_ENCRYPTION_KEY")
	if (taxIdEncryptionKey.byteLength !== 32) {
		throw new Error(`Invalid environment configuration: /TAX_ID_ENCRYPTION_KEY: expected 32 decoded bytes, got ${taxIdEncryptionKey.byteLength}`)
	}

	const taxIdHmacKey = decodeStrictHexKey(parsed.TAX_ID_HMAC_KEY, "TAX_ID_HMAC_KEY")
	if (taxIdHmacKey.byteLength < 32) {
		throw new Error(`Invalid environment configuration: /TAX_ID_HMAC_KEY: expected at least 32 decoded bytes, got ${taxIdHmacKey.byteLength}`)
	}

	return {
		NODE_ENV: parsed.NODE_ENV,
		PORT: parsed.PORT,
		LOG_LEVEL: parsed.LOG_LEVEL,
		CORS_ORIGINS: origins,
		DATABASE_RW_URL: parsed.DATABASE_RW_URL,
		DATABASE_RO_URL: parsed.DATABASE_RO_URL ?? parsed.DATABASE_RW_URL,
		DATABASE_RW_MAX_POOL: parsed.DATABASE_RW_MAX_POOL,
		DATABASE_RO_MAX_POOL: parsed.DATABASE_RO_MAX_POOL,
		DATABASE_CONNECT_TIMEOUT_SECONDS: parsed.DATABASE_CONNECT_TIMEOUT_SECONDS,
		DATABASE_RW_STATEMENT_TIMEOUT_MS: parsed.DATABASE_RW_STATEMENT_TIMEOUT_MS,
		DATABASE_RO_STATEMENT_TIMEOUT_MS: parsed.DATABASE_RO_STATEMENT_TIMEOUT_MS,
		DATABASE_PREPARE: parsed.DATABASE_PREPARE,
		TAX_ID_ENCRYPTION_KEY: taxIdEncryptionKey,
		TAX_ID_HMAC_KEY: taxIdHmacKey,
		AUTH_ENFORCE: parsed.AUTH_ENFORCE,
		COOKIE_DOMAIN: cookieDomain,
		AUTH_USERS: authUsers,
	}
}
