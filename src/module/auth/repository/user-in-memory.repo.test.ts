import { describe, expect, test } from "bun:test"

import type { RequestContext } from "src/core/request-context"
import { UserInMemoryRepository } from "./user-in-memory.repo"

const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

describe("UserInMemoryRepository", () => {
	describe("findByUsername & findById", () => {
		describe("Happy cases", () => {
			test("finds staff user by normalized username and by id", async () => {
				const repo = new UserInMemoryRepository([{ id: 1, username: "Admin.User", fullName: "Somchai", role: "ADMIN", passwordHash: "$argon2id$hash" }])

				const byUsername = await repo.findByUsername(ctx, "admin.user")
				expect(byUsername.isOk()).toBe(true)
				if (byUsername.isOk()) {
					expect(byUsername.value?.id).toBe(1)
					expect(byUsername.value?.role).toBe("ADMIN")
				}

				const byId = await repo.findById(ctx, 1)
				expect(byId.isOk()).toBe(true)
				if (byId.isOk()) {
					expect(byId.value?.username).toBe("admin.user")
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns null when username or id is not found", async () => {
				const repo = new UserInMemoryRepository([{ id: 1, username: "admin", fullName: "Somchai", role: "ADMIN", passwordHash: "$argon2id$hash" }])

				const byUsername = await repo.findByUsername(ctx, "unknown")
				expect(byUsername.isOk() && byUsername.value === null).toBe(true)

				const byId = await repo.findById(ctx, 999)
				expect(byId.isOk() && byId.value === null).toBe(true)
			})
		})
	})
})
