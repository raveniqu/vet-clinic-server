import type { Result } from "neverthrow"

import type { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { Session } from "./session.domain"
import type { StaffUser } from "./staff-user.domain"

export interface UserRepository {
	findByUsername(ctx: RequestContext, normalizedUsername: string): Promise<Result<StaffUser | null, UnexpectedError>>
	findById(ctx: RequestContext, userId: number): Promise<Result<StaffUser | null, UnexpectedError>>
}

export interface SessionRepository {
	set(ctx: RequestContext, tokenHash: string, session: Session, ttlSeconds: number): Promise<Result<void, UnexpectedError>>
	get(ctx: RequestContext, tokenHash: string): Promise<Result<Session | null, UnexpectedError>>
	refreshIfExists(ctx: RequestContext, tokenHash: string, session: Session, ttlSeconds: number): Promise<Result<boolean, UnexpectedError>>
	delete(ctx: RequestContext, tokenHash: string): Promise<Result<void, UnexpectedError>>
	close(): void
}

export interface PasswordHasher {
	verify(inputPassword: string, existingPasswordHash: string): Promise<Result<boolean, UnexpectedError>>
}

export interface TokenGenerator {
	generate(): { readonly rawToken: string; readonly tokenHash: string }
	hash(rawToken: string): string
}
