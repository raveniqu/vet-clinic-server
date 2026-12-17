import { describe, expect, mock, test } from "bun:test"
import { err, ok } from "neverthrow"

import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { SessionRepository, TokenGenerator } from "src/module/auth/domain/auth-ports"
import { Session } from "src/module/auth/domain/session.domain"
import { LogoutService } from "./logout.service"

function makeCtx(aborted: boolean): RequestContext {
	const controller = new AbortController()
	if (aborted) {
		controller.abort()
	}
	return { signal: controller.signal, actor: null }
}

const SAMPLE_SESSION = Session.fromRecord({
	userId: 1,
	role: "ADMIN",
	rememberMe: false,
	createdAt: 1_700_000_000_000,
	lastActiveAt: 1_700_000_000_000,
	ipAddress: "127.0.0.1",
	userAgent: "ua",
})

const tokenGenerator: TokenGenerator = {
	generate: () => ({ rawToken: "sess_1", tokenHash: "hash_1" }),
	hash: (raw) => `hash_${raw}`,
}

describe("LogoutService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("deletes existing session and succeeds idempotently when token is null or missing", async () => {
				const delMock = mock(async () => ok(undefined))
				const repo: SessionRepository = {
					set: async () => ok(undefined),
					get: async (_ctx, hash) => ok(hash === "hash_live" ? SAMPLE_SESSION : null),
					refreshIfExists: async () => ok(true),
					delete: delMock,
					close: () => {},
				}
				const service = new LogoutService(repo, tokenGenerator)

				expect((await service.execute(makeCtx(false), { rawToken: null, ipAddress: "unknown" })).isOk()).toBe(true)
				expect((await service.execute(makeCtx(false), { rawToken: "missing", ipAddress: "unknown" })).isOk()).toBe(true)
				expect(delMock).toHaveBeenCalledTimes(0)

				expect((await service.execute(makeCtx(false), { rawToken: "live", ipAddress: "127.0.0.1" })).isOk()).toBe(true)
				expect(delMock).toHaveBeenCalledTimes(1)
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
				const res = await new LogoutService(repo, tokenGenerator).execute(makeCtx(true), { rawToken: "live", ipAddress: "unknown" })
				expect(res.isErr() && res.error instanceof RequestAbortedError).toBe(true)
			})

			test("propagates UnexpectedError from sessionRepository.get and sessionRepository.delete", async () => {
				const boom = new UnexpectedError("boom", null)
				const getFailRepo: SessionRepository = {
					set: async () => ok(undefined),
					get: async () => err(boom),
					refreshIfExists: async () => ok(true),
					delete: async () => ok(undefined),
					close: () => {},
				}
				const r1 = await new LogoutService(getFailRepo, tokenGenerator).execute(makeCtx(false), { rawToken: "live", ipAddress: "unknown" })
				expect(r1.isErr() && r1.error === boom).toBe(true)

				const delFailRepo: SessionRepository = {
					set: async () => ok(undefined),
					get: async () => ok(SAMPLE_SESSION),
					refreshIfExists: async () => ok(true),
					delete: async () => err(boom),
					close: () => {},
				}
				const r2 = await new LogoutService(delFailRepo, tokenGenerator).execute(makeCtx(false), { rawToken: "live", ipAddress: "unknown" })
				expect(r2.isErr() && r2.error === boom).toBe(true)
			})
		})
	})
})
