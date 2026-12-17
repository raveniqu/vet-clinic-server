import { describe, expect, test } from "bun:test"

import { CryptoTokenGenerator } from "./crypto-token-generator"

describe("CryptoTokenGenerator", () => {
	describe("generate & hash", () => {
		describe("Happy cases", () => {
			test("generates unique sess_ 256-bit base64url tokens with matching 64-char hex sha256 hash", () => {
				const gen = new CryptoTokenGenerator()
				const first = gen.generate()
				const second = gen.generate()

				expect(first.rawToken).toMatch(/^sess_[A-Za-z0-9_-]{43}$/)
				expect(second.rawToken).toMatch(/^sess_[A-Za-z0-9_-]{43}$/)
				expect(first.rawToken).not.toBe(second.rawToken)

				expect(first.tokenHash).toMatch(/^[0-9a-f]{64}$/)
				expect(gen.hash(first.rawToken)).toBe(first.tokenHash)
			})
		})
	})
})
