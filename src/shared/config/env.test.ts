import { describe, expect, test } from "bun:test"

import { loadConfig } from "./env"

const VALID_32B_KEY = Buffer.alloc(32, 0xab).toString("hex")
const VALID_64B_KEY = Buffer.alloc(64, 0xcd).toString("hex")
const SAMPLE_ARGON2ID_HASH = "$argon2id$v=19$m=65536,t=2,p=1$wx4gHD12bI0ehl4mLHCnOoLN7AWry8259JAkd5lzgLQ$OwYmX/JvsdT54rJGRHE+JXnDr+pJyv5TXMT0d3F/ngE"

function encodeAuthUsers(value: unknown): string {
	return Buffer.from(JSON.stringify(value), "utf8").toString("base64")
}

const VALID_AUTH_USERS_BASE64 = encodeAuthUsers([
	{
		id: 1,
		username: "Admin.User",
		full_name: "Somchai Jaidee",
		role: "ADMIN",
		password_hash: SAMPLE_ARGON2ID_HASH,
	},
	{
		id: 2,
		username: "  Reception.One ",
		full_name: "  Suda Rakthai ",
		role: "RECEPTIONIST",
		password_hash: SAMPLE_ARGON2ID_HASH,
	},
])

function makeRawEnv(overrides: Record<string, string | undefined>): Record<string, string | undefined> {
	return {
		NODE_ENV: "test",
		PORT: "3000",
		LOG_LEVEL: "info",
		CORS_ORIGINS: "http://localhost:5173",
		DATABASE_RW_URL: "postgres://user:pass@localhost:5432/vet_clinic_test",
		TAX_ID_ENCRYPTION_KEY: VALID_32B_KEY,
		TAX_ID_HMAC_KEY: VALID_32B_KEY,
		AUTH_USERS_BASE64: VALID_AUTH_USERS_BASE64,
		...overrides,
	}
}

describe("loadConfig", () => {
	describe("Tax ID key validation", () => {
		describe("Happy cases", () => {
			test("decodes valid hex 32-byte TAX_ID_ENCRYPTION_KEY and 32-byte TAX_ID_HMAC_KEY", () => {
				const config = loadConfig(makeRawEnv({}))

				expect(config.TAX_ID_ENCRYPTION_KEY).toBeInstanceOf(Uint8Array)
				expect(config.TAX_ID_ENCRYPTION_KEY.byteLength).toBe(32)
				expect(config.TAX_ID_ENCRYPTION_KEY).toEqual(new Uint8Array(32).fill(0xab))

				expect(config.TAX_ID_HMAC_KEY).toBeInstanceOf(Uint8Array)
				expect(config.TAX_ID_HMAC_KEY.byteLength).toBe(32)
				expect(config.TAX_ID_HMAC_KEY).toEqual(new Uint8Array(32).fill(0xab))
			})

			test("accepts uppercase hex and TAX_ID_HMAC_KEY longer than 32 decoded bytes", () => {
				const config = loadConfig(
					makeRawEnv({
						TAX_ID_ENCRYPTION_KEY: VALID_32B_KEY.toUpperCase(),
						TAX_ID_HMAC_KEY: VALID_64B_KEY,
					})
				)

				expect(config.TAX_ID_ENCRYPTION_KEY).toEqual(new Uint8Array(32).fill(0xab))
				expect(config.TAX_ID_HMAC_KEY.byteLength).toBe(64)
				expect(config.TAX_ID_HMAC_KEY).toEqual(new Uint8Array(64).fill(0xcd))
			})
		})

		describe("Exception cases", () => {
			test("throws when TAX_ID_ENCRYPTION_KEY or TAX_ID_HMAC_KEY is missing or empty", () => {
				expect(() => loadConfig(makeRawEnv({ TAX_ID_ENCRYPTION_KEY: undefined }))).toThrow()
				expect(() => loadConfig(makeRawEnv({ TAX_ID_ENCRYPTION_KEY: "" }))).toThrow()
				expect(() => loadConfig(makeRawEnv({ TAX_ID_HMAC_KEY: undefined }))).toThrow()
				expect(() => loadConfig(makeRawEnv({ TAX_ID_HMAC_KEY: "" }))).toThrow()
			})

			test("throws on invalid hex (non-hex chars, whitespace, odd-length hex, base64 string)", () => {
				const base64Key = Buffer.alloc(32, 0xab).toString("base64")
				for (const bad of ["not-valid-hex!", ` ${VALID_32B_KEY}`, `${VALID_32B_KEY} `, VALID_32B_KEY.slice(0, -1), base64Key]) {
					expect(() => loadConfig(makeRawEnv({ TAX_ID_ENCRYPTION_KEY: bad }))).toThrow()
					expect(() => loadConfig(makeRawEnv({ TAX_ID_HMAC_KEY: bad }))).toThrow()
				}
			})

			test("throws when TAX_ID_ENCRYPTION_KEY is not exact 32 decoded bytes", () => {
				const key31 = Buffer.alloc(31, 0x11).toString("hex")
				const key33 = Buffer.alloc(33, 0x11).toString("hex")

				expect(() => loadConfig(makeRawEnv({ TAX_ID_ENCRYPTION_KEY: key31 }))).toThrow(/TAX_ID_ENCRYPTION_KEY/)
				expect(() => loadConfig(makeRawEnv({ TAX_ID_ENCRYPTION_KEY: key33 }))).toThrow(/TAX_ID_ENCRYPTION_KEY/)
			})

			test("throws when TAX_ID_HMAC_KEY is less than 32 decoded bytes", () => {
				const key31 = Buffer.alloc(31, 0x22).toString("hex")

				expect(() => loadConfig(makeRawEnv({ TAX_ID_HMAC_KEY: key31 }))).toThrow(/TAX_ID_HMAC_KEY/)
			})
		})
	})

	describe("Auth and CORS configuration", () => {
		describe("Happy cases", () => {
			test("decodes and normalizes valid AUTH_USERS_BASE64 and defaults AUTH_ENFORCE to false", () => {
				const config = loadConfig(makeRawEnv({}))

				expect(config.AUTH_ENFORCE).toBe(false)
				expect(config.COOKIE_DOMAIN).toBeNull()
				expect(config.AUTH_USERS).toEqual([
					{
						id: 1,
						username: "admin.user",
						fullName: "Somchai Jaidee",
						role: "ADMIN",
						passwordHash: SAMPLE_ARGON2ID_HASH,
					},
					{
						id: 2,
						username: "reception.one",
						fullName: "Suda Rakthai",
						role: "RECEPTIONIST",
						passwordHash: SAMPLE_ARGON2ID_HASH,
					},
				])
			})

			test("coerces AUTH_ENFORCE=true and parses multiple CORS_ORIGINS", () => {
				const config = loadConfig(
					makeRawEnv({
						AUTH_ENFORCE: "true",
						CORS_ORIGINS: "http://localhost:5173, https://clinic.example.com",
					})
				)

				expect(config.AUTH_ENFORCE).toBe(true)
				expect(config.CORS_ORIGINS).toEqual(["http://localhost:5173", "https://clinic.example.com"])
			})

			test("accepts valid custom Argon2id cost parameters (m, t, p)", () => {
				const customHash = "$argon2id$v=19$m=32768,t=4,p=2$wx4gHD12bI0ehl4mLHCnOo$OwYmX/JvsdT54rJGRHE+JXnDr+pJyv5TXMT0d3F/ngE"
				const config = loadConfig(
					makeRawEnv({
						AUTH_USERS_BASE64: encodeAuthUsers([{ id: 1, username: "custom", full_name: "Custom", role: "ADMIN", password_hash: customHash }]),
					})
				)
				expect(config.AUTH_USERS[0]?.passwordHash).toBe(customHash)
			})

			test("requires and validates COOKIE_DOMAIN in production while ignoring in development and test", () => {
				const prodSubdomain = loadConfig(
					makeRawEnv({
						NODE_ENV: "production",
						COOKIE_DOMAIN: " .example.com ",
					})
				)
				expect(prodSubdomain.COOKIE_DOMAIN).toBe(".example.com")

				const prodHost = loadConfig(
					makeRawEnv({
						NODE_ENV: "production",
						COOKIE_DOMAIN: "api.clinic.example.com",
					})
				)
				expect(prodHost.COOKIE_DOMAIN).toBe("api.clinic.example.com")

				const devConfig = loadConfig(
					makeRawEnv({
						NODE_ENV: "development",
						COOKIE_DOMAIN: "ignored-in-dev",
					})
				)
				expect(devConfig.COOKIE_DOMAIN).toBeNull()
			})
		})

		describe("Exception cases", () => {
			test("rejects wildcard or empty or malformed CORS_ORIGINS", () => {
				for (const bad of ["*", "http://localhost:5173,*", "", "   ", "http://localhost:5173/", "ftp://localhost:5173", "not-a-url"]) {
					expect(() => loadConfig(makeRawEnv({ CORS_ORIGINS: bad }))).toThrow(/CORS_ORIGINS/)
				}
			})

			test("throws in production when COOKIE_DOMAIN is missing, empty, or malformed", () => {
				for (const bad of [
					undefined,
					"",
					"   ",
					"https://example.com",
					"example.com:3000",
					"example.com/path",
					"*.example.com",
					"localhost",
					"example..com",
					"example.com.",
				]) {
					expect(() => loadConfig(makeRawEnv({ NODE_ENV: "production", COOKIE_DOMAIN: bad }))).toThrow(/COOKIE_DOMAIN/)
				}
			})

			test("throws on invalid AUTH_USERS_BASE64 encoding or JSON", () => {
				expect(() => loadConfig(makeRawEnv({ AUTH_USERS_BASE64: undefined }))).toThrow()
				expect(() => loadConfig(makeRawEnv({ AUTH_USERS_BASE64: "" }))).toThrow()
				expect(() => loadConfig(makeRawEnv({ AUTH_USERS_BASE64: "not valid base64!" }))).toThrow(/AUTH_USERS_BASE64/)
				expect(() => loadConfig(makeRawEnv({ AUTH_USERS_BASE64: Buffer.from("{bad json").toString("base64") }))).toThrow(/AUTH_USERS_BASE64/)
				expect(() => loadConfig(makeRawEnv({ AUTH_USERS_BASE64: encodeAuthUsers([]) }))).toThrow(/AUTH_USERS_BASE64/)
			})

			test("throws on invalid staff user entries (duplicate id/username, invalid role, non-argon2id hash, extra props)", () => {
				const badPayloads: unknown[] = [
					[{ id: 0, username: "a", full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH }],
					[{ id: 1.5, username: "a", full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH }],
					[{ id: Number.MAX_SAFE_INTEGER + 1, username: "a", full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH }],
					[
						{ id: 1, username: "a", full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH },
						{ id: 1, username: "b", full_name: "B", role: "RECEPTIONIST", password_hash: SAMPLE_ARGON2ID_HASH },
					],
					[
						{ id: 1, username: "Alice", full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH },
						{ id: 2, username: " alice ", full_name: "B", role: "RECEPTIONIST", password_hash: SAMPLE_ARGON2ID_HASH },
					],
					[{ id: 1, username: "   ", full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH }],
					[{ id: 1, username: "a", full_name: "   ", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH }],
					[{ id: 1, username: "a", full_name: "A", role: "VET", password_hash: SAMPLE_ARGON2ID_HASH }],
					[{ id: 1, username: "a", full_name: "A", role: "ADMIN", password_hash: "$2b$10$notargon2id" }],
					[{ id: 1, username: "a", full_name: "A", role: "ADMIN", password_hash: "$argon2id$" }],
					[{ id: 1, username: "a", full_name: "A", role: "ADMIN", password_hash: "$argon2id$not-a-real-hash" }],
					[
						{
							id: 1,
							username: "a",
							full_name: "A",
							role: "ADMIN",
							password_hash: "$argon2id$v=18$m=65536,t=2,p=1$wx4gHD12bI0ehl4mLHCnOo$OwYmX/JvsdT54rJGRHE+JXnDr+pJyv5TXMT0d3F/ngE",
						},
					],
					[
						{
							id: 1,
							username: "a",
							full_name: "A",
							role: "ADMIN",
							password_hash: "$argon2id$v=19$m=0,t=2,p=1$wx4gHD12bI0ehl4mLHCnOo$OwYmX/JvsdT54rJGRHE+JXnDr+pJyv5TXMT0d3F/ngE",
						},
					],
					[{ id: 1, username: "a", full_name: "A", role: "ADMIN", password_hash: "$argon2id$v=19$m=65536,t=2,p=1$short$short" }],
					[{ id: 1, username: "a".repeat(129), full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH }],
					[{ id: 1, username: "a", full_name: "A", role: "ADMIN", password_hash: SAMPLE_ARGON2ID_HASH, extra: true }],
				]

				for (const payload of badPayloads) {
					expect(() => loadConfig(makeRawEnv({ AUTH_USERS_BASE64: encodeAuthUsers(payload) }))).toThrow(/AUTH_USERS_BASE64/)
				}
			})
		})
	})
})
