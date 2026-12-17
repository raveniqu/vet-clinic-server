import { describe, expect, mock, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import type { AuthenticatedActor, RequestContext } from "src/core/request-context"
import type { SessionRepository, TokenGenerator, UserRepository } from "src/module/auth/domain/auth-ports"
import type { AuthenticateSessionUseCase } from "src/module/auth/use-case/command/authenticate-session/authenticate-session.service"
import { GetCurrentUserService } from "./get-current-user.service"

function makeCtx(aborted: boolean, actor: AuthenticatedActor | null): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort()
	}
	return { signal: controller.signal, actor: actor }
}

const tokenGenerator: TokenGenerator = {
	generate: () => ({ rawToken: "sess_1", tokenHash: "hash_1" }),
	hash: (raw) => `hash_${raw}`,
}

describe("GetCurrentUserService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("uses ctx.actor directly without re-authenticating session when guard already populated actor", async () => {
				const authMock = mock(async () => ok({ userId: 1, role: "ADMIN" as const }))
				const authUseCase: AuthenticateSessionUseCase = { execute: authMock }
				const userRepository: UserRepository = {
					findByUsername: async () => ok(null),
					findById: async () => ok({ id: 2, username: "suda.rec", fullName: "สุดา", role: "RECEPTIONIST", passwordHash: "h" }),
				}
				const sessionRepository: SessionRepository = {
					set: async () => ok(undefined),
					get: async () => ok(null),
					refreshIfExists: async () => ok(true),
					delete: async () => ok(undefined),
					close: () => {},
				}

				const res = await new GetCurrentUserService(authUseCase, userRepository, sessionRepository, tokenGenerator).execute(
					makeCtx(false, { userId: 2, role: "RECEPTIONIST" }),
					{ rawToken: "sess_tok" }
				)

				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value).toEqual({ id: 2, username: "suda.rec", fullName: "สุดา", role: "RECEPTIONIST" })
				}
				expect(authMock).toHaveBeenCalledTimes(0)
			})
		})

		describe("Unhappy cases", () => {
			test("returns UnauthorizedError when actor and rawToken are missing, or deletes orphan session when user is missing", async () => {
				const delMock = mock(async () => ok(undefined))
				const authUseCase: AuthenticateSessionUseCase = {
					execute: async () => ok({ userId: 99, role: "ADMIN" }),
				}
				const userRepository: UserRepository = {
					findByUsername: async () => ok(null),
					findById: async () => ok(null),
				}
				const sessionRepository: SessionRepository = {
					set: async () => ok(undefined),
					get: async () => ok(null),
					refreshIfExists: async () => ok(true),
					delete: delMock,
					close: () => {},
				}
				const service = new GetCurrentUserService(authUseCase, userRepository, sessionRepository, tokenGenerator)

				const noToken = await service.execute(makeCtx(false, null), { rawToken: null })
				expect(noToken.isErr() && noToken.error instanceof UnauthorizedError).toBe(true)

				const orphan = await service.execute(makeCtx(false, null), { rawToken: "orphan_tok" })
				expect(orphan.isErr() && orphan.error instanceof UnauthorizedError).toBe(true)
				expect(delMock).toHaveBeenCalledTimes(1)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is aborted", async () => {
				const service = new GetCurrentUserService(
					{ execute: async () => ok({ userId: 1, role: "ADMIN" }) },
					{ findByUsername: async () => ok(null), findById: async () => ok(null) },
					{ set: async () => ok(undefined), get: async () => ok(null), refreshIfExists: async () => ok(true), delete: async () => ok(undefined), close: () => {} },
					tokenGenerator
				)
				const res = await service.execute(makeCtx(true, null), { rawToken: "tok" })
				expect(res.isErr() && res.error instanceof RequestAbortedError).toBe(true)
			})

			test("propagates UnexpectedError from findById and orphan sessionRepository.delete", async () => {
				const boom = new UnexpectedError("boom", null)
				const authUseCase: AuthenticateSessionUseCase = { execute: async () => ok({ userId: 1, role: "ADMIN" }) }

				const r1 = await new GetCurrentUserService(
					authUseCase,
					{ findByUsername: async () => ok(null), findById: async () => err(boom) },
					{ set: async () => ok(undefined), get: async () => ok(null), refreshIfExists: async () => ok(true), delete: async () => ok(undefined), close: () => {} },
					tokenGenerator
				).execute(makeCtx(false, { userId: 1, role: "ADMIN" }), { rawToken: "tok" })
				expect(r1.isErr() && r1.error === boom).toBe(true)

				const r2 = await new GetCurrentUserService(
					authUseCase,
					{ findByUsername: async () => ok(null), findById: async () => ok(null) },
					{ set: async () => ok(undefined), get: async () => ok(null), refreshIfExists: async () => ok(true), delete: async () => err(boom), close: () => {} },
					tokenGenerator
				).execute(makeCtx(false, { userId: 1, role: "ADMIN" }), { rawToken: "tok" })
				expect(r2.isErr() && r2.error === boom).toBe(true)
			})
		})
	})
})
