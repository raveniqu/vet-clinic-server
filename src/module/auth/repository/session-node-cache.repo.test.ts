import { describe, expect, test } from "bun:test"

import { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import { Session } from "../domain/session.domain"
import { SessionNodeCacheRepository } from "./session-node-cache.repo"

const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

function makeSession(userId: number): Session {
	return Session.fromRecord({
		userId: userId,
		role: "ADMIN",
		rememberMe: false,
		createdAt: 1_700_000_000_000,
		lastActiveAt: 1_700_000_000_000,
		ipAddress: "127.0.0.1",
		userAgent: "test-agent",
	})
}

describe("SessionNodeCacheRepository", () => {
	describe("set / get / refreshIfExists / delete / close", () => {
		describe("Happy cases", () => {
			test("stores, retrieves, refreshes, and deletes sessions", async () => {
				const repo = new SessionNodeCacheRepository({ maxKeys: 10 })
				try {
					const session = makeSession(1)
					const setRes = await repo.set(ctx, "hash-1", session, 60)
					expect(setRes.isOk()).toBe(true)

					const getRes = await repo.get(ctx, "hash-1")
					expect(getRes.isOk()).toBe(true)
					if (getRes.isOk()) {
						expect(getRes.value).toBeInstanceOf(Session)
						expect(getRes.value?.toRecord()).toEqual(session.toRecord())
					}

					const updated = Session.fromRecord({ ...session.toRecord(), lastActiveAt: session.lastActiveAt + 5000 })
					const refreshRes = await repo.refreshIfExists(ctx, "hash-1", updated, 120)
					expect(refreshRes.isOk() && refreshRes.value === true).toBe(true)

					const getAfterRefresh = await repo.get(ctx, "hash-1")
					expect(getAfterRefresh.isOk() && getAfterRefresh.value?.lastActiveAt === updated.lastActiveAt).toBe(true)

					const delRes = await repo.delete(ctx, "hash-1")
					expect(delRes.isOk()).toBe(true)

					const getAfterDel = await repo.get(ctx, "hash-1")
					expect(getAfterDel.isOk() && getAfterDel.value === null).toBe(true)

					// refreshIfExists() on a deleted/missing key must return ok(false) and not resurrect it
					const refreshMissing = await repo.refreshIfExists(ctx, "hash-1", updated, 120)
					expect(refreshMissing.isOk() && refreshMissing.value === false).toBe(true)
					const getAfterMissingRefresh = await repo.get(ctx, "hash-1")
					expect(getAfterMissingRefresh.isOk() && getAfterMissingRefresh.value === null).toBe(true)
				} finally {
					repo.close()
				}
			})
		})

		describe("Exception cases", () => {
			test("maps maxKeys capacity exhaustion (ECACHEFULL) to UnexpectedError", async () => {
				const repo = new SessionNodeCacheRepository({ maxKeys: 1 })
				try {
					const first = await repo.set(ctx, "hash-1", makeSession(1), 60)
					expect(first.isOk()).toBe(true)

					const overflow = await repo.set(ctx, "hash-2", makeSession(2), 60)
					expect(overflow.isErr()).toBe(true)
					if (overflow.isErr()) {
						expect(overflow.error).toBeInstanceOf(UnexpectedError)
					}
				} finally {
					repo.close()
				}
			})
		})
	})
})
