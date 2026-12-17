import { type Result, err, ok } from "neverthrow"

import { RequestAbortedError, UnauthorizedError, type UnexpectedError } from "src/core/errors"
import type { AuthenticatedActor, RequestContext, StaffRole } from "src/core/request-context"
import type { SessionRepository, TokenGenerator, UserRepository } from "src/module/auth/domain/auth-ports"
import type { AuthenticateSessionUseCase } from "src/module/auth/use-case/command/authenticate-session/authenticate-session.service"

export type GetCurrentUserRequest = {
	readonly rawToken: string | null
}

export type CurrentUserDto = {
	readonly id: number
	readonly username: string
	readonly fullName: string
	readonly role: StaffRole
}

export type GetCurrentUserError = UnauthorizedError | RequestAbortedError | UnexpectedError

export interface GetCurrentUserUseCase {
	execute(ctx: RequestContext, req: GetCurrentUserRequest): Promise<Result<CurrentUserDto, GetCurrentUserError>>
}

export class GetCurrentUserService implements GetCurrentUserUseCase {
	constructor(
		private readonly authenticateSession: AuthenticateSessionUseCase,
		private readonly userRepository: UserRepository,
		private readonly sessionRepository: SessionRepository,
		private readonly tokenGenerator: TokenGenerator
	) {}

	async execute(ctx: RequestContext, req: GetCurrentUserRequest): Promise<Result<CurrentUserDto, GetCurrentUserError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		let actor: AuthenticatedActor | null = ctx.actor
		if (actor === null) {
			if (req.rawToken === null || req.rawToken.length === 0) {
				return err(new UnauthorizedError("Unauthorized"))
			}

			const authRes = await this.authenticateSession.execute(ctx, { rawToken: req.rawToken })
			if (authRes.isErr()) {
				return err(authRes.error)
			}
			actor = authRes.value
		}

		const userRes = await this.userRepository.findById(ctx, actor.userId)
		if (userRes.isErr()) {
			return err(userRes.error)
		}

		const user = userRes.value
		if (user === null) {
			if (req.rawToken !== null && req.rawToken.length > 0) {
				const deleteRes = await this.sessionRepository.delete(ctx, this.tokenGenerator.hash(req.rawToken))
				if (deleteRes.isErr()) {
					return err(deleteRes.error)
				}
			}
			return err(new UnauthorizedError("Unauthorized"))
		}

		return ok({
			id: user.id,
			username: user.username,
			fullName: user.fullName,
			role: user.role,
		})
	}
}
