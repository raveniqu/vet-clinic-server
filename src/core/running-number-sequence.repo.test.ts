import { describe, expect, test } from "bun:test"

import { formatRunningCode } from "./running-number-sequence.repo"

describe("formatRunningCode", () => {
	describe("Happy cases", () => {
		test("zero-pads sequence numbers under 10000 for OWN and PET prefixes", () => {
			expect(formatRunningCode("OWN", "202612", "AB", 1)).toBe("OWN-202612-AB0001")
			expect(formatRunningCode("PET", "202612", "XY", 42)).toBe("PET-202612-XY0042")
			expect(formatRunningCode("OWN", "202612", "ZZ", 9999)).toBe("OWN-202612-ZZ9999")
		})

		test("preserves all digits when sequence number reaches 10000 or more", () => {
			expect(formatRunningCode("PET", "202612", "CD", 10000)).toBe("PET-202612-CD10000")
		})
	})
})
