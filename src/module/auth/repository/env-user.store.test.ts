import { describe, expect, test } from "bun:test"

import type { RequestContext } from "src/core/request-context"
import { EnvUserStore } from "./env-user.store"

const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

describe("EnvUserStore", () => {
	describe("findByUsername & findById", () => {
		describe("Happy cases", () => {
			test("finds staff user by normalized username and by id", async () => {
				const store = new EnvUserStore([{ id: 1, username: "Admin.User", fullName: "Somchai", role: "ADMIN", passwordHash: "$argon2id$hash" }])

				const byUsername = await store.findByUsername(ctx, "admin.user")
				expect(byUsername.isOk()).toBe(true)
				if (byUsername.isOk()) {
					expect(byUsername.value?.id).toBe(1)
					expect(byUsername.value?.role).toBe("ADMIN")
				}

				const byId = await store.findById(ctx, 1)
				expect(byId.isOk()).toBe(true)
				if (byId.isOk()) {
					expect(byId.value?.username).toBe("admin.user")
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns null when username or id is not found", async () => {
				const store = new EnvUserStore([{ id: 1, username: "admin", fullName: "Somchai", role: "ADMIN", passwordHash: "$argon2id$hash" }])

				const byUsername = await store.findByUsername(ctx, "unknown")
				expect(byUsername.isOk() && byUsername.value === null).toBe(true)

				const byId = await store.findById(ctx, 999)
				expect(byId.isOk() && byId.value === null).toBe(true)
			})
		})
	})
})
