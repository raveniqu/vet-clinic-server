import { describe, expect, mock, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PasswordHasher, SessionRepository, TokenGenerator, UserRepository } from "src/module/auth/domain/auth-ports"
import type { StaffUser } from "src/module/auth/domain/staff-user.domain"
import { LoginService } from "./login.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort()
	}
	return { signal: controller.signal, actor: null }
}

const SAMPLE_USER: StaffUser = {
	id: 1,
	username: "somchai.admin",
	fullName: "สมชาย ใจดี",
	role: "ADMIN",
	passwordHash: "$argon2id$v=19$m=65536,t=2,p=1$salt$hash",
}

function makeDeps(overrides?: {
	readonly userRepository?: Partial<UserRepository>
	readonly sessionRepository?: Partial<SessionRepository>
	readonly passwordHasher?: Partial<PasswordHasher>
}) {
	const userRepository: UserRepository = {
		findByUsername: async () => ok(SAMPLE_USER),
		findById: async () => ok(SAMPLE_USER),
		...overrides?.userRepository,
	}
	const sessionRepository: SessionRepository = {
		set: async () => ok(undefined),
		get: async () => ok(null),
		refreshIfExists: async () => ok(true),
		delete: async () => ok(undefined),
		close: () => {},
		...overrides?.sessionRepository,
	}
	const passwordHasher: PasswordHasher = {
		verify: async () => ok(true),
		...overrides?.passwordHasher,
	}
	const tokenGenerator: TokenGenerator = {
		generate: () => ({ rawToken: "sess_new", tokenHash: "hash_new" }),
		hash: (raw) => `hash_${raw}`,
	}
	const clock = { now: () => new Date(1_700_000_000_000) }
	return { userRepository, sessionRepository, passwordHasher, tokenGenerator, clock }
}

describe("LoginService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("normalizes username, revokes existing session, stores new session, and returns rawToken", async () => {
				const delMock = mock(async () => ok(undefined))
				const setMock = mock(async () => ok(undefined))
				const deps = makeDeps({ sessionRepository: { delete: delMock, set: setMock } })
				const service = new LoginService(deps.userRepository, deps.sessionRepository, deps.passwordHasher, deps.tokenGenerator, deps.clock)

				const res = await service.execute(makeCtx(false), {
					username: "  SoMcHaI.AdMiN ",
					password: "  Secret  ",
					rememberMe: true,
					existingRawToken: "old_tok",
					ipAddress: "127.0.0.1",
					userAgent: "ua",
				})

				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value).toEqual({ rawToken: "sess_new", rememberMe: true })
				}
				expect(delMock).toHaveBeenCalledTimes(1)
				expect(setMock).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("returns UnauthorizedError on blank or unknown username without calling passwordHasher.verify", async () => {
				const verifyMock = mock(async () => ok(true))
				const deps = makeDeps({
					userRepository: { findByUsername: async () => ok(null) },
					passwordHasher: { verify: verifyMock },
				})
				const service = new LoginService(deps.userRepository, deps.sessionRepository, deps.passwordHasher, deps.tokenGenerator, deps.clock)

				const blankRes = await service.execute(makeCtx(false), {
					username: "   ",
					password: "pw",
					rememberMe: false,
					existingRawToken: null,
					ipAddress: "unknown",
					userAgent: "",
				})
				expect(blankRes.isErr() && blankRes.error instanceof UnauthorizedError).toBe(true)

				const unknownRes = await service.execute(makeCtx(false), {
					username: "nobody",
					password: "pw",
					rememberMe: false,
					existingRawToken: null,
					ipAddress: "unknown",
					userAgent: "",
				})
				expect(unknownRes.isErr() && unknownRes.error instanceof UnauthorizedError).toBe(true)
				expect(verifyMock).toHaveBeenCalledTimes(0)
			})

			test("returns UnauthorizedError on wrong password without revoking existing session", async () => {
				const delMock = mock(async () => ok(undefined))
				const deps = makeDeps({
					passwordHasher: { verify: async () => ok(false) },
					sessionRepository: { delete: delMock },
				})
				const service = new LoginService(deps.userRepository, deps.sessionRepository, deps.passwordHasher, deps.tokenGenerator, deps.clock)

				const res = await service.execute(makeCtx(false), {
					username: "somchai.admin",
					password: "wrong",
					rememberMe: false,
					existingRawToken: "old_tok",
					ipAddress: "unknown",
					userAgent: "",
				})

				expect(res.isErr() && res.error instanceof UnauthorizedError).toBe(true)
				expect(delMock).toHaveBeenCalledTimes(0)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is aborted", async () => {
				const deps = makeDeps()
				const service = new LoginService(deps.userRepository, deps.sessionRepository, deps.passwordHasher, deps.tokenGenerator, deps.clock)

				const res = await service.execute(makeCtx(true), {
					username: "somchai.admin",
					password: "pw",
					rememberMe: false,
					existingRawToken: null,
					ipAddress: "unknown",
					userAgent: "",
				})
				expect(res.isErr() && res.error instanceof RequestAbortedError).toBe(true)
			})

			test("propagates UnexpectedError from userRepository, passwordHasher, and sessionRepository", async () => {
				const boom = new UnexpectedError("boom", null)
				const s1 = makeDeps({ userRepository: { findByUsername: async () => err(boom) } })
				const r1 = await new LoginService(s1.userRepository, s1.sessionRepository, s1.passwordHasher, s1.tokenGenerator, s1.clock).execute(makeCtx(false), {
					username: "a",
					password: "pw",
					rememberMe: false,
					existingRawToken: null,
					ipAddress: "unknown",
					userAgent: "",
				})
				expect(r1.isErr() && r1.error === boom).toBe(true)

				const s2 = makeDeps({ passwordHasher: { verify: async () => err(boom) } })
				const r2 = await new LoginService(s2.userRepository, s2.sessionRepository, s2.passwordHasher, s2.tokenGenerator, s2.clock).execute(makeCtx(false), {
					username: "a",
					password: "pw",
					rememberMe: false,
					existingRawToken: null,
					ipAddress: "unknown",
					userAgent: "",
				})
				expect(r2.isErr() && r2.error === boom).toBe(true)

				const s3 = makeDeps({ sessionRepository: { set: async () => err(boom) } })
				const r3 = await new LoginService(s3.userRepository, s3.sessionRepository, s3.passwordHasher, s3.tokenGenerator, s3.clock).execute(makeCtx(false), {
					username: "a",
					password: "pw",
					rememberMe: false,
					existingRawToken: null,
					ipAddress: "unknown",
					userAgent: "",
				})
				expect(r3.isErr() && r3.error === boom).toBe(true)
			})
		})
	})
})
