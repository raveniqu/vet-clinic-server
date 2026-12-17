import { type Result, err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { RequestAbortedError, UnauthorizedError, type UnexpectedError } from "src/core/errors"
import type { AuthenticatedActor, RequestContext } from "src/core/request-context"
import type { SessionStore, TokenGenerator } from "src/module/auth/domain/auth-ports"
import { evaluateAndRefreshSession } from "src/module/auth/domain/session.domain"

export type AuthenticateSessionRequest = {
	readonly rawToken: string
}

export type AuthenticateSessionError = UnauthorizedError | RequestAbortedError | UnexpectedError

export interface AuthenticateSessionUseCase {
	execute(ctx: RequestContext, req: AuthenticateSessionRequest): Promise<Result<AuthenticatedActor, AuthenticateSessionError>>
}

export class AuthenticateSessionService implements AuthenticateSessionUseCase {
	constructor(
		private readonly sessionStore: SessionStore,
		private readonly tokenGenerator: TokenGenerator,
		private readonly clock: Clock
	) {}

	async execute(ctx: RequestContext, req: AuthenticateSessionRequest): Promise<Result<AuthenticatedActor, AuthenticateSessionError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		if (req.rawToken.length === 0) {
			return err(new UnauthorizedError("Unauthorized"))
		}

		const tokenHash = this.tokenGenerator.hash(req.rawToken)
		const sessionRes = await this.sessionStore.get(ctx, tokenHash)
		if (sessionRes.isErr()) {
			return err(sessionRes.error)
		}

		const session = sessionRes.value
		if (session === null) {
			return err(new UnauthorizedError("Unauthorized"))
		}

		const outcome = evaluateAndRefreshSession(session, this.clock.now().getTime())
		if (outcome.status === "expired") {
			const deleteRes = await this.sessionStore.delete(ctx, tokenHash)
			if (deleteRes.isErr()) {
				return err(deleteRes.error)
			}
			return err(new UnauthorizedError("Unauthorized"))
		}

		const touchRes = await this.sessionStore.touch(ctx, tokenHash, outcome.session, outcome.ttlSeconds)
		if (touchRes.isErr()) {
			return err(touchRes.error)
		}
		if (!touchRes.value) {
			return err(new UnauthorizedError("Unauthorized"))
		}

		return ok({
			userId: outcome.session.userId,
			role: outcome.session.role,
		})
	}
}
