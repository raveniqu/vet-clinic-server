import { describe, expect, mock, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnauthorizedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { SessionRepository, TokenGenerator } from "src/module/auth/domain/auth-ports"
import { Session, type SessionRecord } from "src/module/auth/domain/session.domain"
import { AuthenticateSessionService } from "./authenticate-session.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort()
	}
	return { signal: controller.signal, actor: null }
}

const tokenGenerator: TokenGenerator = {
	generate: () => ({ rawToken: "sess_1", tokenHash: "hash_1" }),
	hash: (raw) => `hash_${raw}`,
}

function makeSession(overrides?: Partial<SessionRecord>): Session {
	return Session.fromRecord({
		userId: 1,
		role: "ADMIN",
		rememberMe: false,
		createdAt: 1_700_000_000_000,
		lastActiveAt: 1_700_000_000_000,
		ipAddress: "127.0.0.1",
		userAgent: "ua",
		...overrides,
	})
}

describe("AuthenticateSessionService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("refreshes active session and returns AuthenticatedActor", async () => {
				const refreshMock = mock(async () => ok(true))
				const repo: SessionRepository = {
					set: async () => ok(undefined),
					get: async () => ok(makeSession()),
					refreshIfExists: refreshMock,
					delete: async () => ok(undefined),
					close: () => {},
				}
				const clock = { now: () => new Date(1_700_000_060_000) }
				const res = await new AuthenticateSessionService(repo, tokenGenerator, clock).execute(makeCtx(false), { rawToken: "tok" })

				expect(res.isOk()).toBe(true)
				if (res.isOk()) {
					expect(res.value).toEqual({ userId: 1, role: "ADMIN" })
				}
				expect(refreshMock).toHaveBeenCalledTimes(1)
			})
		})

		describe("Unhappy cases", () => {
			test("returns UnauthorizedError on empty token, missing session, or expired session (deleting expired)", async () => {
				const delMock = mock(async () => ok(undefined))
				const repo: SessionRepository = {
					set: async () => ok(undefined),
					get: async (_ctx, hash) => ok(hash === "hash_expired" ? makeSession() : null),
					refreshIfExists: async () => ok(true),
					delete: delMock,
					close: () => {},
				}
				const clock = { now: () => new Date(1_700_000_000_000 + 3600 * 1000) }
				const service = new AuthenticateSessionService(repo, tokenGenerator, clock)

				expect((await service.execute(makeCtx(false), { rawToken: "" })).isErr()).toBe(true)
				expect((await service.execute(makeCtx(false), { rawToken: "missing" })).isErr()).toBe(true)

				const expiredRes = await service.execute(makeCtx(false), { rawToken: "expired" })
				expect(expiredRes.isErr() && expiredRes.error instanceof UnauthorizedError).toBe(true)
				expect(delMock).toHaveBeenCalledTimes(1)
			})

			test("returns UnauthorizedError when refreshIfExists() reports session was concurrently deleted (ok(false))", async () => {
				const repo: SessionRepository = {
					set: async () => ok(undefined),
					get: async () => ok(makeSession()),
					refreshIfExists: async () => ok(false),
					delete: async () => ok(undefined),
					close: () => {},
				}
				const clock = { now: () => new Date(1_700_000_010_000) }
				const res = await new AuthenticateSessionService(repo, tokenGenerator, clock).execute(makeCtx(false), { rawToken: "tok" })

				expect(res.isErr() && res.error instanceof UnauthorizedError).toBe(true)
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError when signal is aborted", async () => {
				const repo: SessionRepository = {
					set: async () => ok(undefined),
					get: async () => ok(null),
					refreshIfExists: async () => ok(true),
					delete: async () => ok(undefined),
					close: () => {},
				}
				const clock = { now: () => new Date(1_700_000_000_000) }
				const res = await new AuthenticateSessionService(repo, tokenGenerator, clock).execute(makeCtx(true), { rawToken: "tok" })
				expect(res.isErr() && res.error instanceof RequestAbortedError).toBe(true)
			})

			test("propagates UnexpectedError from get, expired delete, and refreshIfExists", async () => {
				const boom = new UnexpectedError("boom", null)
				const clockActive = { now: () => new Date(1_700_000_010_000) }
				const clockExpired = { now: () => new Date(1_700_000_000_000 + 3600 * 1000) }

				const r1 = await new AuthenticateSessionService(
					{ set: async () => ok(undefined), get: async () => err(boom), refreshIfExists: async () => ok(true), delete: async () => ok(undefined), close: () => {} },
					tokenGenerator,
					clockActive
				).execute(makeCtx(false), { rawToken: "tok" })
				expect(r1.isErr() && r1.error === boom).toBe(true)

				const r2 = await new AuthenticateSessionService(
					{ set: async () => ok(undefined), get: async () => ok(makeSession()), refreshIfExists: async () => ok(true), delete: async () => err(boom), close: () => {} },
					tokenGenerator,
					clockExpired
				).execute(makeCtx(false), { rawToken: "tok" })
				expect(r2.isErr() && r2.error === boom).toBe(true)

				const r3 = await new AuthenticateSessionService(
					{
						set: async () => ok(undefined),
						get: async () => ok(makeSession()),
						refreshIfExists: async () => err(boom),
						delete: async () => ok(undefined),
						close: () => {},
					},
					tokenGenerator,
					clockActive
				).execute(makeCtx(false), { rawToken: "tok" })
				expect(r3.isErr() && r3.error === boom).toBe(true)
			})
		})
	})
})
