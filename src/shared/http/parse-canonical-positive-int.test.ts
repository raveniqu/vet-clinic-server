import { describe, expect, it } from "bun:test"

import { parseCanonicalPositiveInt } from "./parse-canonical-positive-int"

describe("parseCanonicalPositiveInt", () => {
	describe("Happy cases", () => {
		it("parses canonical positive safe integers", () => {
			expect(parseCanonicalPositiveInt("1")).toBe(1)
			expect(parseCanonicalPositiveInt("42")).toBe(42)
			expect(parseCanonicalPositiveInt(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER)
		})
	})

	describe("Unhappy cases", () => {
		it("rejects zero, leading zeros, signs, whitespace, non-digits, and unsafe integers", () => {
			expect(parseCanonicalPositiveInt("")).toBeNull()
			expect(parseCanonicalPositiveInt("0")).toBeNull()
			expect(parseCanonicalPositiveInt("01")).toBeNull()
			expect(parseCanonicalPositiveInt("-1")).toBeNull()
			expect(parseCanonicalPositiveInt("+1")).toBeNull()
			expect(parseCanonicalPositiveInt("1.5")).toBeNull()
			expect(parseCanonicalPositiveInt(" 1")).toBeNull()
			expect(parseCanonicalPositiveInt("1 ")).toBeNull()
			expect(parseCanonicalPositiveInt("abc")).toBeNull()
			expect(parseCanonicalPositiveInt("9007199254740992")).toBeNull()
		})
	})
})
