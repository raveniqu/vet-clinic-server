import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { type LogRecord, configure, reset } from "@logtape/logtape"

import { createApp } from "src/app"
import type { Clock } from "src/core/clock"
import type { PresetStaffUserConfig } from "src/shared/config/env"
import type { SessionCookieOptions } from "src/shared/http/session-cookie"
import { BunPasswordHasher } from "./bun-password-hasher"
import { CryptoTokenGenerator } from "./crypto-token-generator"
import type { UserRepository } from "./domain/auth-ports"
import { createAuthModule } from "./index"
import { SessionNodeCacheRepository } from "./repository/session-node-cache.repo"
import { createAuthRoutes } from "./routes"
import { AuthenticateSessionService } from "./use-case/command/authenticate-session/authenticate-session.service"
import { LoginService } from "./use-case/command/login/login.service"
import { LogoutService } from "./use-case/command/logout/logout.service"
import { GetCurrentUserService } from "./use-case/query/get-current-user/get-current-user.service"

const TEST_PASSWORD = "  Secret Pass 123  "
const TEST_PASSWORD_HASH = Bun.password.hashSync(TEST_PASSWORD, { algorithm: "argon2id" })

const TEST_USERS: readonly PresetStaffUserConfig[] = [
	{
		id: 1,
		username: "somchai.admin",
		fullName: "สมชาย ใจดี",
		role: "ADMIN",
		passwordHash: TEST_PASSWORD_HASH,
	},
	{
		id: 2,
		username: "suda.rec",
		fullName: "สุดา รักไทย",
		role: "RECEPTIONIST",
		passwordHash: TEST_PASSWORD_HASH,
	},
]

const capturedLogs: LogRecord[] = []

function logEvent(record: LogRecord): unknown {
	return new Map(Object.entries(record.properties)).get("event")
}

beforeAll(async () => {
	await configure({
		contextLocalStorage: new AsyncLocalStorage(),
		sinks: {
			memory: (record) => {
				capturedLogs.push(record)
			},
		},
		loggers: [
			{ category: ["app", "auth"], lowestLevel: "debug", sinks: ["memory"] },
			{ category: ["logtape", "meta"], lowestLevel: "error", sinks: ["memory"] },
		],
	})
})

afterAll(async () => {
	await reset()
})

function makeMutableClock(initialMs: number): { readonly clock: Clock; advanceMs(deltaMs: number): void } {
	let currentMs = initialMs
	return {
		clock: {
			now: () => new Date(currentMs),
		},
		advanceMs(deltaMs: number) {
			currentMs += deltaMs
		},
	}
}

function makeTestApp(options?: {
	readonly nodeEnv?: "development" | "test" | "production"
	readonly cookieOptions?: SessionCookieOptions
	readonly maxSessions?: number
	readonly initialNowMs?: number
	readonly users?: readonly PresetStaffUserConfig[]
}) {
	const mutableClock = makeMutableClock(options?.initialNowMs ?? 1_700_000_000_000)
	const nodeEnv = options?.nodeEnv ?? "test"
	const cookieOptions = options?.cookieOptions ?? {
		secure: nodeEnv === "production",
		domain: nodeEnv === "production" ? ".example.com" : null,
	}
	const authModule = createAuthModule({
		users: options?.users ?? TEST_USERS,
		clock: mutableClock.clock,
		cookieOptions: cookieOptions,
		maxSessions: options?.maxSessions,
	})
	const app = createApp({
		nodeEnv: nodeEnv,
		corsOrigins: ["http://localhost:5173"],
		authRoutes: authModule.routes,
	})

	return {
		app: app,
		clock: mutableClock,
		close: () => authModule.close(),
	}
}

function extractSessionCookiePair(setCookieHeader: string | null): string {
	expect(setCookieHeader).not.toBeNull()
	const firstPart = (setCookieHeader ?? "").split(";")[0] ?? ""
	expect(firstPart).toMatch(/^session_id=sess_/)
	return firstPart
}

describe("Auth routes (/api/v1/auth/*)", () => {
	describe("POST /api/v1/auth/login", () => {
		describe("Happy cases", () => {
			test("issues 204 and HttpOnly browser session cookie (no Max-Age), normalizes username, keeps password verbatim, and emits audit log", async () => {
				capturedLogs.length = 0
				const { app, close } = makeTestApp()
				try {
					const res = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: {
								"content-type": "application/json",
								"cf-connecting-ip": "203.0.113.10",
								"user-agent": "BunTest/1.0",
							},
							body: JSON.stringify({
								username: "  SoMcHaI.AdMiN  ",
								password: TEST_PASSWORD,
								remember_me: false,
							}),
						})
					)

					expect(res.status).toBe(204)
					expect(await res.text()).toBe("")
					const setCookie = res.headers.get("set-cookie")
					expect(setCookie).toMatch(/^session_id=sess_[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax$/)
					expect(setCookie).not.toContain("Max-Age=")
					expect(setCookie).not.toContain("Secure")
					expect(setCookie).not.toContain("Domain=")
					expect(res.headers.get("x-content-type-options")).toBe("nosniff")
					expect(res.headers.get("cache-control")).toBe("no-store")

					const loginLog = capturedLogs.find((r) => logEvent(r) === "login_success")
					expect(loginLog).toBeDefined()
					expect(loginLog?.properties).toMatchObject({
						event: "login_success",
						userId: 1,
						username: "somchai.admin",
						rememberMe: false,
						ip: "203.0.113.10",
					})
					const serializedLog = JSON.stringify(loginLog?.properties)
					expect(serializedLog).not.toContain(TEST_PASSWORD)
					expect(serializedLog).not.toContain("sess_")
				} finally {
					close()
				}
			})

			test("issues persistent cookie with Max-Age=2592000 when remember_me is true and Secure/Domain in production", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "production" })
				try {
					const res = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: {
								"content-type": "application/json",
								"x-forwarded-for": "198.51.100.2, 10.0.0.1",
							},
							body: JSON.stringify({
								username: "suda.rec",
								password: TEST_PASSWORD,
								remember_me: true,
							}),
						})
					)

					expect(res.status).toBe(204)
					const setCookie = res.headers.get("set-cookie")
					expect(setCookie).toContain("Max-Age=2592000")
					expect(setCookie).toContain("Secure")
					expect(setCookie).toContain("Domain=.example.com")
					expect(res.headers.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains")
				} finally {
					close()
				}
			})

			test("supports multiple concurrent sessions per user and revokes existing cookie sent on login", async () => {
				const { app, close } = makeTestApp()
				try {
					const login1 = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					const cookie1 = extractSessionCookiePair(login1.headers.get("set-cookie"))

					// Second login WITHOUT cookie creates an independent concurrent session
					const login2 = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					const cookie2 = extractSessionCookiePair(login2.headers.get("set-cookie"))
					expect(cookie2).not.toBe(cookie1)

					// Both sessions work
					expect((await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie1 } }))).status).toBe(200)
					expect((await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie2 } }))).status).toBe(200)

					// Re-login WITH cookie1 revokes cookie1 and issues cookie3
					const login3 = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json", cookie: cookie1 },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					const cookie3 = extractSessionCookiePair(login3.headers.get("set-cookie"))

					expect((await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie1 } }))).status).toBe(401)
					expect((await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie2 } }))).status).toBe(200)
					expect((await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie3 } }))).status).toBe(200)
				} finally {
					close()
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns 400 on malformed JSON, missing fields, unknown properties, or oversized password", async () => {
				const { app, close } = makeTestApp()
				try {
					const badBodies: string[] = [
						"{bad",
						JSON.stringify({ username: "somchai.admin", remember_me: false }),
						JSON.stringify({ password: TEST_PASSWORD, remember_me: false }),
						JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD }),
						JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false, extra_field: true }),
						JSON.stringify({ username: "somchai.admin", password: "a".repeat(257), remember_me: false }),
					]

					for (const body of badBodies) {
						const res = await app.handle(
							new Request("http://localhost/api/v1/auth/login", {
								method: "POST",
								headers: { "content-type": "application/json" },
								body: body,
							})
						)
						expect(res.status).toBe(400)
						const json = (await res.json()) as { error_message: string }
						expect(typeof json.error_message).toBe("string")
					}
				} finally {
					close()
				}
			})

			test("returns 401 without clearing cookies on unknown username or wrong password, and redacts unknown username in logs", async () => {
				capturedLogs.length = 0
				const { app, close } = makeTestApp()
				try {
					const validLogin = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					const existingCookie = extractSessionCookiePair(validLogin.headers.get("set-cookie"))

					const unknownRes = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json", cookie: existingCookie },
							body: JSON.stringify({ username: "mistyped-password-as-username", password: "wrong", remember_me: false }),
						})
					)
					expect(unknownRes.status).toBe(401)
					expect(unknownRes.headers.get("set-cookie")).toBeNull()
					expect(await unknownRes.json()).toEqual({ error_message: "Invalid username or password" })

					const wrongPassRes = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD.trim(), remember_me: false }),
						})
					)
					expect(wrongPassRes.status).toBe(401)
					expect(wrongPassRes.headers.get("set-cookie")).toBeNull()
					expect(await wrongPassRes.json()).toEqual({ error_message: "Invalid username or password" })

					// Existing session was NOT revoked by failed login
					expect((await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: existingCookie } }))).status).toBe(200)

					const failedLogs = capturedLogs.filter((r) => logEvent(r) === "login_failed")
					expect(failedLogs.length).toBe(2)
					expect(failedLogs[0]?.properties).toMatchObject({
						event: "login_failed",
						ip: "unknown",
						reason: "unknown_user",
					})
					expect(Object.keys(failedLogs[0]?.properties ?? {})).not.toContain("username")
					expect(JSON.stringify(failedLogs[0]?.properties)).not.toContain("mistyped-password-as-username")
					expect(failedLogs[1]?.properties).toMatchObject({
						event: "login_failed",
						username: "somchai.admin",
						ip: "unknown",
						reason: "invalid_password",
					})
				} finally {
					close()
				}
			})
		})

		describe("Exception cases", () => {
			test("returns 500 Internal Server Error when session store hits maxKeys capacity (ECACHEFULL)", async () => {
				const { app, close } = makeTestApp({ maxSessions: 1 })
				try {
					const first = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					expect(first.status).toBe(204)

					const overflow = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "suda.rec", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					expect(overflow.status).toBe(500)
					expect(await overflow.json()).toEqual({ error_message: "Internal Server Error" })
				} finally {
					close()
				}
			})
		})
	})

	describe("POST /api/v1/auth/logout", () => {
		describe("Happy cases", () => {
			test("revokes active session, clears cookie, emits logout audit log, and is idempotent", async () => {
				capturedLogs.length = 0
				const { app, close } = makeTestApp()
				try {
					const loginRes = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					const cookie = extractSessionCookiePair(loginRes.headers.get("set-cookie"))

					const logoutRes = await app.handle(
						new Request("http://localhost/api/v1/auth/logout", {
							method: "POST",
							headers: { cookie: cookie, "cf-connecting-ip": "203.0.113.55" },
						})
					)
					expect(logoutRes.status).toBe(204)
					expect(logoutRes.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")

					const logoutLog = capturedLogs.find((r) => logEvent(r) === "logout")
					expect(logoutLog?.properties).toMatchObject({
						event: "logout",
						userId: 1,
						ip: "203.0.113.55",
					})

					// Subsequent /me is 401
					const meAfterLogout = await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie } }))
					expect(meAfterLogout.status).toBe(401)

					// Idempotent logout with no cookie
					const secondLogout = await app.handle(new Request("http://localhost/api/v1/auth/logout", { method: "POST" }))
					expect(secondLogout.status).toBe(204)
					expect(secondLogout.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
				} finally {
					close()
				}
			})
		})
	})

	describe("GET /api/v1/auth/me", () => {
		describe("Happy cases", () => {
			test("returns authenticated user and refreshes sliding TTL up to 24h absolute lifetime", async () => {
				const { app, clock, close } = makeTestApp()
				try {
					const loginRes = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					const cookie = extractSessionCookiePair(loginRes.headers.get("set-cookie"))

					// Advance 45m (within 1h idle TTL) -> refreshes lastActiveAt
					clock.advanceMs(45 * 60 * 1000)
					const me1 = await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie } }))
					expect(me1.status).toBe(200)
					expect(await me1.json()).toEqual({
						user: {
							id: 1,
							username: "somchai.admin",
							full_name: "สมชาย ใจดี",
							role: "ADMIN",
						},
					})

					// Advance another 45m (total 90m since login, but only 45m idle) -> still active!
					clock.advanceMs(45 * 60 * 1000)
					const me2 = await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie } }))
					expect(me2.status).toBe(200)

					// Advance to 24h total -> hard absolute expiration
					clock.advanceMs(22.5 * 60 * 60 * 1000)
					const meExpired = await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie } }))
					expect(meExpired.status).toBe(401)
					expect(meExpired.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
				} finally {
					close()
				}
			})
		})

		describe("Unhappy cases", () => {
			test("returns 401 without Clear-Cookie when no cookie sent, and clears cookie when invalid cookie sent", async () => {
				const { app, close } = makeTestApp()
				try {
					const noCookie = await app.handle(new Request("http://localhost/api/v1/auth/me"))
					expect(noCookie.status).toBe(401)
					expect(noCookie.headers.get("set-cookie")).toBeNull()
					expect(await noCookie.json()).toEqual({ error_message: "Unauthorized" })

					const badCookie = await app.handle(
						new Request("http://localhost/api/v1/auth/me", {
							headers: { cookie: "session_id=sess_invalid_token" },
						})
					)
					expect(badCookie.status).toBe(401)
					expect(badCookie.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
					expect(await badCookie.json()).toEqual({ error_message: "Unauthorized" })
				} finally {
					close()
				}
			})

			test("deletes orphaned session and clears cookie when user is missing from UserStore", async () => {
				const { ok } = await import("neverthrow")
				const clock: Clock = { now: () => new Date(1_700_000_000_000) }
				const sessionRepository = new SessionNodeCacheRepository({ maxKeys: 10 })
				const tokenGenerator = new CryptoTokenGenerator()
				const passwordHasher = new BunPasswordHasher()
				const missingOnFindByIdRepo: UserRepository = {
					findByUsername: async () =>
						ok({
							id: 1,
							username: "somchai.admin",
							fullName: "สมชาย ใจดี",
							role: "ADMIN",
							passwordHash: TEST_PASSWORD_HASH,
						}),
					findById: async () => ok(null),
				}
				const authSession = new AuthenticateSessionService(sessionRepository, tokenGenerator, clock)
				const routes = createAuthRoutes({
					loginService: new LoginService(missingOnFindByIdRepo, sessionRepository, passwordHasher, tokenGenerator, clock),
					logoutService: new LogoutService(sessionRepository, tokenGenerator),
					getCurrentUserService: new GetCurrentUserService(authSession, missingOnFindByIdRepo, sessionRepository, tokenGenerator),
					cookieOptions: { secure: false, domain: null },
				})
				const app = createApp({ nodeEnv: "test", corsOrigins: ["http://localhost:5173"], authRoutes: routes })

				try {
					const loginRes = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "somchai.admin", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					const cookiePair = extractSessionCookiePair(loginRes.headers.get("set-cookie"))
					const rawToken = cookiePair.slice("session_id=".length)

					const meRes = await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookiePair } }))
					expect(meRes.status).toBe(401)
					expect(meRes.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
					expect(await meRes.json()).toEqual({ error_message: "Unauthorized" })

					const stored = await sessionRepository.get({ signal: new AbortController().signal, actor: null }, tokenGenerator.hash(rawToken))
					expect(stored.isOk() && stored.value === null).toBe(true)
				} finally {
					sessionRepository.close()
				}
			})
		})
	})
})
