import { type Result, ResultAsync, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import type { PasswordHasher } from "./domain/auth-ports"

// Pre-computed Argon2id hash for constant-time dummy verification on unknown usernames.
const DUMMY_ARGON2ID_HASH = "$argon2id$v=19$m=65536,t=2,p=1$wx4gHD12bI0ehl4mLHCnOoLN7AWry8259JAkd5lzgLQ$OwYmX/JvsdT54rJGRHE+JXnDr+pJyv5TXMT0d3F/ngE"

export class BunPasswordHasher implements PasswordHasher {
	async verify(password: string, passwordHash: string): Promise<Result<boolean, UnexpectedError>> {
		const res = await ResultAsync.fromPromise(Bun.password.verify(password, passwordHash, "argon2id"), (error) => new UnexpectedError("Password verification failed", error))
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(res.value)
	}

	async verifyDummy(password: string): Promise<Result<void, UnexpectedError>> {
		const res = await ResultAsync.fromPromise(
			Bun.password.verify(password, DUMMY_ARGON2ID_HASH, "argon2id"),
			(error) => new UnexpectedError("Dummy password verification failed", error)
		)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(undefined)
	}
}
