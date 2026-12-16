import { describe, expect, test } from "bun:test"

import { BunPasswordHasher } from "./bun-password-hasher"

describe("BunPasswordHasher", () => {
	describe("verify & verifyDummy", () => {
		describe("Happy cases", () => {
			test("verifies matching password against Argon2id hash and rejects wrong password", async () => {
				const hasher = new BunPasswordHasher()
				const hash = await Bun.password.hash("secret-pass", { algorithm: "argon2id" })

				const good = await hasher.verify("secret-pass", hash)
				expect(good.isOk() && good.value === true).toBe(true)

				const bad = await hasher.verify("wrong-pass", hash)
				expect(bad.isOk() && bad.value === false).toBe(true)
			})

			test("runs dummy Argon2id verification without error", async () => {
				const hasher = new BunPasswordHasher()
				const dummy = await hasher.verifyDummy("any-password")
				expect(dummy.isOk()).toBe(true)
			})
		})
	})
})
