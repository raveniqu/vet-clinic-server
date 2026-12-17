import { describe, expect, test } from "bun:test"

import { REMEMBER_COOKIE_MAX_AGE_SECONDS, REMEMBER_IDLE_TTL_SECONDS, REMEMBER_MAX_LIFETIME_MS, SHORT_IDLE_TTL_SECONDS, SHORT_MAX_LIFETIME_MS, Session } from "./session.domain"

describe("Session domain entity", () => {
	describe("createNew", () => {
		describe("Happy cases", () => {
			test("creates non-persistent session with 1h idle TTL", () => {
				const now = 1_700_000_000_000
				const created = Session.createNew(
					{
						userId: 1,
						role: "ADMIN",
						rememberMe: false,
						ipAddress: "127.0.0.1",
						userAgent: "test-agent",
					},
					now
				)

				expect(created.ttlSeconds).toBe(SHORT_IDLE_TTL_SECONDS)
				expect(created.session.createdAt).toBe(now)
				expect(created.session.lastActiveAt).toBe(now)
				expect(Session.cookieMaxAgeSeconds(false)).toBeNull()
			})

			test("creates persistent session with 7d idle TTL and 30d cookie Max-Age", () => {
				const now = 1_700_000_000_000
				const created = Session.createNew(
					{
						userId: 2,
						role: "RECEPTIONIST",
						rememberMe: true,
						ipAddress: "127.0.0.1",
						userAgent: "test-agent",
					},
					now
				)

				expect(created.ttlSeconds).toBe(REMEMBER_IDLE_TTL_SECONDS)
				expect(Session.cookieMaxAgeSeconds(true)).toBe(REMEMBER_COOKIE_MAX_AGE_SECONDS)
			})
		})
	})

	describe("evaluateAndCalculateTtl", () => {
		describe("Happy cases", () => {
			test("refreshes lastActiveAt and caps TTL at remaining absolute lifetime (remember_me=false)", () => {
				const start = 1_700_000_000_000
				const { session } = Session.createNew({ userId: 1, role: "ADMIN", rememberMe: false, ipAddress: "127.0.0.1", userAgent: "ua" }, start)

				// 23h 45m elapsed -> 15m (900s) remaining < 1h idle TTL (3600s)
				const now = start + SHORT_MAX_LIFETIME_MS - 900_000
				const active = Session.fromRecord({ ...session.toRecord(), lastActiveAt: now - 1000 })
				const outcome = active.evaluateAndCalculateTtl(now)

				expect(outcome.status).toBe("active")
				if (outcome.status === "active") {
					expect(outcome.session.lastActiveAt).toBe(now)
					expect(outcome.ttlSeconds).toBe(900)
				}
			})

			test("caps TTL at remaining 30d absolute lifetime (remember_me=true) and never returns 0", () => {
				const start = 1_700_000_000_000
				const { session } = Session.createNew({ userId: 1, role: "ADMIN", rememberMe: true, ipAddress: "127.0.0.1", userAgent: "ua" }, start)

				// 500ms before 30d absolute cap
				const now = start + REMEMBER_MAX_LIFETIME_MS - 500
				const active = Session.fromRecord({ ...session.toRecord(), lastActiveAt: now - 1000 })
				const outcome = active.evaluateAndCalculateTtl(now)

				expect(outcome.status).toBe("active")
				if (outcome.status === "active") {
					expect(outcome.ttlSeconds).toBe(1)
				}
			})
		})

		describe("Unhappy cases", () => {
			test("expires when absolute max lifetime is reached or exceeded", () => {
				const start = 1_700_000_000_000
				const { session } = Session.createNew({ userId: 1, role: "ADMIN", rememberMe: false, ipAddress: "127.0.0.1", userAgent: "ua" }, start)

				const atCap = Session.fromRecord({ ...session.toRecord(), lastActiveAt: start + SHORT_MAX_LIFETIME_MS - 1000 })
				expect(atCap.evaluateAndCalculateTtl(start + SHORT_MAX_LIFETIME_MS)).toEqual({ status: "expired" })
			})

			test("expires when sliding idle TTL is reached or exceeded", () => {
				const start = 1_700_000_000_000
				const { session } = Session.createNew({ userId: 1, role: "ADMIN", rememberMe: false, ipAddress: "127.0.0.1", userAgent: "ua" }, start)

				expect(session.evaluateAndCalculateTtl(start + SHORT_IDLE_TTL_SECONDS * 1000)).toEqual({ status: "expired" })
			})
		})
	})
})
