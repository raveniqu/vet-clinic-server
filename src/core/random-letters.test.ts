import { describe, expect, test } from "bun:test"

import { CryptoRandomLettersGenerator } from "./random-letters"

describe("CryptoRandomLettersGenerator", () => {
	describe("nextTwoLetters", () => {
		describe("Happy cases", () => {
			test("generates two uppercase ASCII A-Z letters", () => {
				const generator = new CryptoRandomLettersGenerator()

				for (let i = 0; i < 50; i++) {
					const letters = generator.nextTwoLetters()
					expect(letters).toMatch(/^[A-Z]{2}$/)
				}
			})
		})
	})
})
