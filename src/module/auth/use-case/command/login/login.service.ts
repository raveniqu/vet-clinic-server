import { getLogger } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import type { Clock } from "src/core/clock"
import { RequestAbortedError, UnauthorizedError, type UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PasswordHasher, SessionStore, TokenGenerator, UserStore } from "../../../domain/auth-ports"
import { createSessionRecord } from "../../../domain/session.domain"
import { normalizeUsername } from "../../../domain/staff-user.domain"

export type LoginRequest = {
	readonly username: string
	readonly password: string
	readonly rememberMe: boolean
	readonly existingRawToken: string | null
	readonly ipAddress: string
	readonly userAgent: string
}

export type LoginResult = {
	readonly rawToken: string
	readonly rememberMe: boolean
}

export type LoginError = UnauthorizedError | RequestAbortedError | UnexpectedError

export interface LoginUseCase {
	execute(ctx: RequestContext, req: LoginRequest): Promise<Result<LoginResult, LoginError>>
}

const logger = getLogger(["app", "auth"])

export class LoginService implements LoginUseCase {
	constructor(
		private readonly userStore: UserStore,
		private readonly sessionStore: SessionStore,
		private readonly passwordHasher: PasswordHasher,
		private readonly tokenGenerator: TokenGenerator,
		private readonly clock: Clock
	) {}

	async execute(ctx: RequestContext, req: LoginRequest): Promise<Result<LoginResult, LoginError>> {
		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		const normalized = normalizeUsername(req.username)
		if (normalized.length === 0) {
			const dummyRes = await this.passwordHasher.verifyDummy(req.password)
			if (dummyRes.isErr()) {
				return err(dummyRes.error)
			}
			logger.warn("login_failed", { event: "login_failed", ip: req.ipAddress, reason: "unknown_user" })
			return err(new UnauthorizedError("Invalid username or password"))
		}

		const userRes = await this.userStore.findByUsername(ctx, normalized)
		if (userRes.isErr()) {
			return err(userRes.error)
		}

		const user = userRes.value
		if (user === null) {
			const dummyRes = await this.passwordHasher.verifyDummy(req.password)
			if (dummyRes.isErr()) {
				return err(dummyRes.error)
			}
			logger.warn("login_failed", { event: "login_failed", ip: req.ipAddress, reason: "unknown_user" })
			return err(new UnauthorizedError("Invalid username or password"))
		}

		const verifyRes = await this.passwordHasher.verify(req.password, user.passwordHash)
		if (verifyRes.isErr()) {
			return err(verifyRes.error)
		}

		if (!verifyRes.value) {
			logger.warn("login_failed", {
				event: "login_failed",
				username: user.username,
				ip: req.ipAddress,
				reason: "invalid_password",
			})
			return err(new UnauthorizedError("Invalid username or password"))
		}

		if (ctx.signal.aborted) {
			return err(new RequestAbortedError("Request aborted", ctx.signal.reason))
		}

		if (req.existingRawToken !== null && req.existingRawToken.length > 0) {
			const revokeRes = await this.sessionStore.delete(ctx, this.tokenGenerator.hash(req.existingRawToken))
			if (revokeRes.isErr()) {
				return err(revokeRes.error)
			}
		}

		const pair = this.tokenGenerator.generate()
		const record = createSessionRecord(
			{
				userId: user.id,
				role: user.role,
				rememberMe: req.rememberMe,
				ipAddress: req.ipAddress,
				userAgent: req.userAgent,
			},
			this.clock.now().getTime()
		)

		const storeRes = await this.sessionStore.set(ctx, pair.tokenHash, record.session, record.ttlSeconds)
		if (storeRes.isErr()) {
			return err(storeRes.error)
		}

		logger.info("login_success", {
			event: "login_success",
			userId: user.id,
			username: user.username,
			rememberMe: req.rememberMe,
			ip: req.ipAddress,
		})

		return ok({
			rawToken: pair.rawToken,
			rememberMe: req.rememberMe,
		})
	}
}
