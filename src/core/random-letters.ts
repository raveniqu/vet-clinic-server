export interface RandomLettersGenerator {
	nextTwoLetters(): string
}

const UPPERCASE_ENGLISH_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const LETTER_COUNT = UPPERCASE_ENGLISH_LETTERS.length
const REJECTION_LIMIT = 256 - (256 % LETTER_COUNT)

export class CryptoRandomLettersGenerator implements RandomLettersGenerator {
	nextTwoLetters(): string {
		const letters: string[] = []
		const buffer = new Uint8Array(8)
		while (letters.length < 2) {
			crypto.getRandomValues(buffer)
			for (const byte of buffer) {
				if (byte < REJECTION_LIMIT) {
					const ch = UPPERCASE_ENGLISH_LETTERS[byte % LETTER_COUNT]
					if (ch !== undefined) {
						letters.push(ch)
						if (letters.length === 2) {
							break
						}
					}
				}
			}
		}
		return letters.join("")
	}
}
