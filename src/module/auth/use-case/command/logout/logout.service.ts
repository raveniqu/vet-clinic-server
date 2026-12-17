import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { SessionRepository, TokenGenerator } from "src/module/auth/domain/auth-ports"

export type LogoutRequest = {
	readonly rawToken: string | null
	readonly ipAddress: string
}

export type LogoutError = RequestAbortedError | UnexpectedError

export interface LogoutUseCase {
	execute(ctx: RequestContext, req: LogoutRequest): Promise<Result<void, LogoutError>>
}

const logger = getLogger(["app", "auth"])

export class LogoutService implements LogoutUseCase {
	constructor(
		private readonly sessionRepository: SessionRepository,
		private readonly tokenGenerator: TokenGenerator
	) {}

	async execute(ctx: RequestContext, req: LogoutRequest): Promise<Result<void, LogoutError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		if (req.rawToken === null || req.rawToken.length === 0) {
			return ok(undefined)
		}

		const tokenHash = this.tokenGenerator.hash(req.rawToken)
		const existingRes = await this.sessionRepository.get(ctx, tokenHash)
		if (existingRes.isErr()) {
			return err(existingRes.error)
		}

		const existing = existingRes.value
		if (existing === null) {
			return ok(undefined)
		}

		const deleteRes = await this.sessionRepository.delete(ctx, tokenHash)
		if (deleteRes.isErr()) {
			return err(deleteRes.error)
		}

		logger.info("logout", {
			event: "logout",
			userId: existing.userId,
			ip: req.ipAddress,
		})

		return ok(undefined)
	}
}
