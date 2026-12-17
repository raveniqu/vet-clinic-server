import { describe, expect, test } from "bun:test"

import { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { SessionData } from "../domain/session.domain"
import { NodeCacheSessionStore } from "./node-cache-session.store"

const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

function makeSession(userId: number): SessionData {
	return {
		userId: userId,
		role: "ADMIN",
		rememberMe: false,
		createdAt: 1_700_000_000_000,
		lastActiveAt: 1_700_000_000_000,
		ipAddress: "127.0.0.1",
		userAgent: "test-agent",
	}
}

describe("NodeCacheSessionStore", () => {
	describe("set / get / touch / delete / close", () => {
		describe("Happy cases", () => {
			test("stores, retrieves, touches, and deletes sessions", async () => {
				const store = new NodeCacheSessionStore({ maxKeys: 10 })
				try {
					const session = makeSession(1)
					const setRes = await store.set(ctx, "hash-1", session, 60)
					expect(setRes.isOk()).toBe(true)

					const getRes = await store.get(ctx, "hash-1")
					expect(getRes.isOk()).toBe(true)
					if (getRes.isOk()) {
						expect(getRes.value).toEqual(session)
					}

					const updated = { ...session, lastActiveAt: session.lastActiveAt + 5000 }
					const touchRes = await store.touch(ctx, "hash-1", updated, 120)
					expect(touchRes.isOk() && touchRes.value === true).toBe(true)

					const getAfterTouch = await store.get(ctx, "hash-1")
					expect(getAfterTouch.isOk() && getAfterTouch.value?.lastActiveAt === updated.lastActiveAt).toBe(true)

					const delRes = await store.delete(ctx, "hash-1")
					expect(delRes.isOk()).toBe(true)

					const getAfterDel = await store.get(ctx, "hash-1")
					expect(getAfterDel.isOk() && getAfterDel.value === null).toBe(true)

					// touch() on a deleted/missing key must return ok(false) and not resurrect it
					const touchMissing = await store.touch(ctx, "hash-1", updated, 120)
					expect(touchMissing.isOk() && touchMissing.value === false).toBe(true)
					const getAfterMissingTouch = await store.get(ctx, "hash-1")
					expect(getAfterMissingTouch.isOk() && getAfterMissingTouch.value === null).toBe(true)
				} finally {
					store.close()
				}
			})
		})

		describe("Exception cases", () => {
			test("maps maxKeys capacity exhaustion (ECACHEFULL) to UnexpectedError", async () => {
				const store = new NodeCacheSessionStore({ maxKeys: 1 })
				try {
					const first = await store.set(ctx, "hash-1", makeSession(1), 60)
					expect(first.isOk()).toBe(true)

					const overflow = await store.set(ctx, "hash-2", makeSession(2), 60)
					expect(overflow.isErr()).toBe(true)
					if (overflow.isErr()) {
						expect(overflow.error).toBeInstanceOf(UnexpectedError)
					}
				} finally {
					store.close()
				}
			})
		})
	})
})
