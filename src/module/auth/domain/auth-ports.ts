import type { Result } from "neverthrow"

import type { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { SessionData } from "./session.domain"
import type { StaffUser } from "./staff-user.domain"

export interface UserStore {
	findByUsername(ctx: RequestContext, normalizedUsername: string): Promise<Result<StaffUser | null, UnexpectedError>>
	findById(ctx: RequestContext, userId: number): Promise<Result<StaffUser | null, UnexpectedError>>
}

export interface SessionStore {
	set(ctx: RequestContext, tokenHash: string, session: SessionData, ttlSeconds: number): Promise<Result<void, UnexpectedError>>
	get(ctx: RequestContext, tokenHash: string): Promise<Result<SessionData | null, UnexpectedError>>
	touch(ctx: RequestContext, tokenHash: string, session: SessionData, ttlSeconds: number): Promise<Result<boolean, UnexpectedError>>
	delete(ctx: RequestContext, tokenHash: string): Promise<Result<void, UnexpectedError>>
	close(): void
}

export interface PasswordHasher {
	verify(password: string, passwordHash: string): Promise<Result<boolean, UnexpectedError>>
	verifyDummy(password: string): Promise<Result<void, UnexpectedError>>
}

export interface TokenGenerator {
	generate(): { readonly rawToken: string; readonly tokenHash: string }
	hash(rawToken: string): string
}
