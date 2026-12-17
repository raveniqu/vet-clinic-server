import { type Result, ResultAsync, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import type { PasswordHasher } from "./domain/auth-ports"

export class BunPasswordHasher implements PasswordHasher {
	async verify(inputPassword: string, existingPasswordHash: string): Promise<Result<boolean, UnexpectedError>> {
		const res = await ResultAsync.fromPromise(
			Bun.password.verify(inputPassword, existingPasswordHash, "argon2id"),
			(error) => new UnexpectedError("Password verification failed", error)
		)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(res.value)
	}
}
