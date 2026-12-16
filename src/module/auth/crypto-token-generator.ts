import type { TokenGenerator } from "./domain/auth-ports"

const SESSION_TOKEN_PREFIX = "sess_"

export class CryptoTokenGenerator implements TokenGenerator {
	generate(): { readonly rawToken: string; readonly tokenHash: string } {
		const randomBytes = crypto.getRandomValues(new Uint8Array(32))
		const rawToken = `${SESSION_TOKEN_PREFIX}${Buffer.from(randomBytes).toString("base64url")}`
		return {
			rawToken: rawToken,
			tokenHash: this.hash(rawToken),
		}
	}

	hash(rawToken: string): string {
		return new Bun.CryptoHasher("sha256").update(rawToken).digest("hex")
	}
}
