import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { type LogRecord, configure, reset } from "@logtape/logtape"
import { Elysia, t } from "elysia"

import { err } from "neverthrow"
import { createApp } from "src/app"
import type { Clock } from "src/core/clock"
import { RequestAbortedError, UnexpectedError } from "src/core/errors"
import { createAuthModule } from "src/module/auth"
import type { PresetStaffUserConfig } from "src/shared/config/env"
import { type SessionAuthenticator, newAuthPlugin } from "./auth-plugin"

const TEST_PASSWORD = "SecretPassword123!"
const TEST_PASSWORD_HASH = Bun.password.hashSync(TEST_PASSWORD, { algorithm: "argon2id" })

const TEST_USERS: readonly PresetStaffUserConfig[] = [
	{
		id: 1,
		username: "admin.user",
		fullName: "Admin User",
		role: "ADMIN",
		passwordHash: TEST_PASSWORD_HASH,
	},
	{
		id: 2,
		username: "rec.user",
		fullName: "Reception User",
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

function makeTestApp(options: {
	readonly nodeEnv: "development" | "test" | "production"
	readonly authEnforce: boolean
	readonly allowedOrigins?: readonly string[]
}) {
	let currentMs = 1_700_000_000_000
	const clock: Clock = { now: () => new Date(currentMs) }
	const cookieOptions = {
		secure: options.nodeEnv === "production",
		domain: options.nodeEnv === "production" ? ".example.com" : null,
	}
	const allowedOrigins = [...(options.allowedOrigins ?? ["https://clinic.example.com"])]

	const authModule = createAuthModule({
		users: TEST_USERS,
		clock: clock,
		cookieOptions: cookieOptions,
	})

	// Simulated business module sub-router calling .use(newAuthPlugin()) for static typing
	const businessRoutes = new Elysia({ name: "test-business-routes", normalize: false })
		.use(newAuthPlugin())
		.get("/api/v1/clinic/ping", ({ ctx }) => ({ actor: ctx.actor }))
		.post("/api/v1/clinic/items", ({ ctx }) => ({ actor: ctx.actor }), {
			body: t.Object({ name: t.String() }, { additionalProperties: false }),
		})
		.put("/api/v1/clinic/items/1", ({ ctx }) => ({ actor: ctx.actor }))
		.patch("/api/v1/clinic/items/1", ({ ctx }) => ({ actor: ctx.actor }))
		.delete("/api/v1/clinic/items/1", ({ ctx }) => ({ actor: ctx.actor }))

	const app = createApp({
		nodeEnv: options.nodeEnv,
		corsOrigins: allowedOrigins,
		authGuard: {
			nodeEnv: options.nodeEnv,
			authEnforce: options.authEnforce,
			allowedOrigins: allowedOrigins,
			cookieOptions: cookieOptions,
			authenticateSession: authModule.authenticateSession,
		},
		authRoutes: authModule.routes,
	}).use(businessRoutes)

	return {
		app: app,
		advanceMs(deltaMs: number) {
			currentMs += deltaMs
		},
		close: () => authModule.close(),
	}
}

async function loginAndGetCookie(app: ReturnType<typeof makeTestApp>["app"], username: string, origin?: string): Promise<string> {
	const headers = new Headers({ "content-type": "application/json" })
	if (origin !== undefined) {
		headers.set("origin", origin)
	}
	const res = await app.handle(
		new Request("http://localhost/api/v1/auth/login", {
			method: "POST",
			headers: headers,
			body: JSON.stringify({ username: username, password: TEST_PASSWORD, remember_me: false }),
		})
	)
	expect(res.status).toBe(204)
	const pair = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
	expect(pair).toMatch(/^session_id=sess_/)
	return pair
}

describe("Global auth guard and Origin CSRF protection", () => {
	describe("Public allowlist and 404 preservation", () => {
		describe("Happy cases", () => {
			test("allows GET /api/v1/health, POST /api/v1/auth/login, POST /api/v1/auth/logout without cookie even when AUTH_ENFORCE=true", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "test", authEnforce: true })
				try {
					const healthRes = await app.handle(new Request("http://localhost/api/v1/health"))
					expect(healthRes.status).toBe(204)

					const logoutRes = await app.handle(new Request("http://localhost/api/v1/auth/logout", { method: "POST" }))
					expect(logoutRes.status).toBe(204)

					const loginRes = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ username: "admin.user", password: TEST_PASSWORD, remember_me: false }),
						})
					)
					expect(loginRes.status).toBe(204)
				} finally {
					close()
				}
			})

			test("preserves 404 Not Found on unmatched routes even when AUTH_ENFORCE=true in production without Origin", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "production", authEnforce: true })
				try {
					const getUnknown = await app.handle(new Request("http://localhost/api/v1/does-not-exist"))
					expect(getUnknown.status).toBe(404)

					const postUnknown = await app.handle(new Request("http://localhost/api/v1/does-not-exist", { method: "POST" }))
					expect(postUnknown.status).toBe(404)
				} finally {
					close()
				}
			})

			test("allows HEAD and trailing-slash variants on public allowlist in both Phase 1 and Phase 2 while keeping /me enforced", async () => {
				for (const authEnforce of [false, true]) {
					const { app, close } = makeTestApp({ nodeEnv: "test", authEnforce: authEnforce })
					try {
						expect((await app.handle(new Request("http://localhost/api/v1/health", { method: "HEAD" }))).status).toBe(204)
						expect((await app.handle(new Request("http://localhost/api/v1/health/", { method: "GET" }))).status).toBe(204)
						expect((await app.handle(new Request("http://localhost/api/v1/auth/logout/", { method: "POST" }))).status).toBe(204)
						const loginSlash = await app.handle(
							new Request("http://localhost/api/v1/auth/login/", {
								method: "POST",
								headers: { "content-type": "application/json" },
								body: JSON.stringify({ username: "admin.user", password: TEST_PASSWORD, remember_me: false }),
							})
						)
						expect(loginSlash.status).toBe(204)

						expect((await app.handle(new Request("http://localhost/api/v1/auth/me/"))).status).toBe(401)
					} finally {
						close()
					}
				}
			})

			test("serves guarded GET /api/v1/auth/me 200 through production wiring in both Phase 1 and Phase 2", async () => {
				for (const authEnforce of [false, true]) {
					const { app, close } = makeTestApp({ nodeEnv: "production", authEnforce: authEnforce })
					try {
						const cookie = await loginAndGetCookie(app, "admin.user", "https://clinic.example.com")
						const meRes = await app.handle(new Request("http://localhost/api/v1/auth/me", { headers: { cookie: cookie } }))
						expect(meRes.status).toBe(200)
						expect(await meRes.json()).toEqual({
							id: 1,
							username: "admin.user",
							full_name: "Admin User",
							role: "ADMIN",
						})
					} finally {
						close()
					}
				}
			})
		})
	})

	describe("Phase 1 soft launch (AUTH_ENFORCE=false)", () => {
		describe("Happy cases", () => {
			test("bypasses missing cookie on business route with ctx.actor=null and emits auth_soft_bypass audit log", async () => {
				capturedLogs.length = 0
				const { app, close } = makeTestApp({ nodeEnv: "test", authEnforce: false })
				try {
					const res = await app.handle(
						new Request("http://localhost/api/v1/clinic/ping", {
							headers: { "cf-connecting-ip": "203.0.113.77" },
						})
					)
					expect(res.status).toBe(200)
					expect(await res.json()).toEqual({ actor: null })

					// Empty session_id= (e.g. Apidog default cookie param) is treated as absent in Phase 1
					const emptyCookieRes = await app.handle(
						new Request("http://localhost/api/v1/clinic/ping", {
							headers: { cookie: "session_id=" },
						})
					)
					expect(emptyCookieRes.status).toBe(200)
					expect(await emptyCookieRes.json()).toEqual({ actor: null })

					const bypassLog = capturedLogs.find((r) => logEvent(r) === "auth_soft_bypass")
					expect(bypassLog?.properties).toMatchObject({
						event: "auth_soft_bypass",
						method: "GET",
						path: "/api/v1/clinic/ping",
						ip: "203.0.113.77",
					})
				} finally {
					close()
				}
			})

			test("populates ctx.actor on business route with valid cookie, refreshes sliding TTL, and does not emit auth_soft_bypass", async () => {
				capturedLogs.length = 0
				const { app, advanceMs, close } = makeTestApp({ nodeEnv: "test", authEnforce: false })
				try {
					const cookie = await loginAndGetCookie(app, "rec.user")
					capturedLogs.length = 0

					advanceMs(40 * 60 * 1000)
					const res = await app.handle(
						new Request("http://localhost/api/v1/clinic/ping", {
							headers: { cookie: cookie },
						})
					)
					expect(res.status).toBe(200)
					expect(await res.json()).toEqual({
						actor: { userId: 2, role: "RECEPTIONIST" },
					})
					expect(capturedLogs.some((r) => logEvent(r) === "auth_soft_bypass")).toBe(false)

					// Advance another 40m (80m total, 40m since last request) -> still valid due to sliding refresh
					advanceMs(40 * 60 * 1000)
					const res2 = await app.handle(
						new Request("http://localhost/api/v1/clinic/ping", {
							headers: { cookie: cookie },
						})
					)
					expect(res2.status).toBe(200)
				} finally {
					close()
				}
			})
		})

		describe("Unhappy cases", () => {
			test("always enforces GET /api/v1/auth/me even when AUTH_ENFORCE=false", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "test", authEnforce: false })
				try {
					const res = await app.handle(new Request("http://localhost/api/v1/auth/me"))
					expect(res.status).toBe(401)
					expect(res.headers.get("set-cookie")).toBeNull()
					expect(await res.json()).toEqual({ error_message: "Unauthorized" })
				} finally {
					close()
				}
			})

			test("rejects invalid or expired cookie with 401 and Clear-Cookie even when AUTH_ENFORCE=false", async () => {
				const { app, advanceMs, close } = makeTestApp({ nodeEnv: "test", authEnforce: false })
				try {
					const badRes = await app.handle(
						new Request("http://localhost/api/v1/clinic/ping", {
							headers: { cookie: "session_id=sess_bogus" },
						})
					)
					expect(badRes.status).toBe(401)
					expect(badRes.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
					expect(await badRes.json()).toEqual({ error_message: "Unauthorized" })

					const cookie = await loginAndGetCookie(app, "admin.user")
					advanceMs(61 * 60 * 1000)
					const expiredRes = await app.handle(
						new Request("http://localhost/api/v1/clinic/ping", {
							headers: { cookie: cookie },
						})
					)
					expect(expiredRes.status).toBe(401)
					expect(expiredRes.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
				} finally {
					close()
				}
			})
		})
	})

	describe("Phase 2 strict enforcement (AUTH_ENFORCE=true)", () => {
		describe("Happy cases", () => {
			test("allows both ADMIN and RECEPTIONIST actors on clinic routes", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "test", authEnforce: true })
				try {
					const adminCookie = await loginAndGetCookie(app, "admin.user")
					const recCookie = await loginAndGetCookie(app, "rec.user")

					const adminRes = await app.handle(new Request("http://localhost/api/v1/clinic/ping", { headers: { cookie: adminCookie } }))
					expect(adminRes.status).toBe(200)
					expect(await adminRes.json()).toEqual({ actor: { userId: 1, role: "ADMIN" } })

					const recRes = await app.handle(new Request("http://localhost/api/v1/clinic/ping", { headers: { cookie: recCookie } }))
					expect(recRes.status).toBe(200)
					expect(await recRes.json()).toEqual({ actor: { userId: 2, role: "RECEPTIONIST" } })
				} finally {
					close()
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects missing cookie with 401 (no Clear-Cookie) and invalid cookie with 401 + Clear-Cookie", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "test", authEnforce: true })
				try {
					const missing = await app.handle(new Request("http://localhost/api/v1/clinic/ping"))
					expect(missing.status).toBe(401)
					expect(missing.headers.get("set-cookie")).toBeNull()
					expect(await missing.json()).toEqual({ error_message: "Unauthorized" })

					const invalid = await app.handle(new Request("http://localhost/api/v1/clinic/ping", { headers: { cookie: "session_id=invalid" } }))
					expect(invalid.status).toBe(401)
					expect(invalid.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
				} finally {
					close()
				}
			})
		})
	})

	describe("Strict production Origin CSRF check", () => {
		describe("Happy cases", () => {
			test("allows state-changing requests in production when Origin is in CORS_ORIGINS, and allows GET without Origin", async () => {
				const { app, close } = makeTestApp({
					nodeEnv: "production",
					authEnforce: true,
					allowedOrigins: ["https://clinic.example.com"],
				})
				try {
					const cookie = await loginAndGetCookie(app, "admin.user", "https://clinic.example.com")

					const getRes = await app.handle(new Request("http://localhost/api/v1/clinic/ping", { headers: { cookie: cookie } }))
					expect(getRes.status).toBe(200)

					const postRes = await app.handle(
						new Request("http://localhost/api/v1/clinic/items", {
							method: "POST",
							headers: {
								"content-type": "application/json",
								origin: "https://clinic.example.com",
								cookie: cookie,
							},
							body: JSON.stringify({ name: "item" }),
						})
					)
					expect(postRes.status).toBe(200)
				} finally {
					close()
				}
			})

			test("is inactive in development and test environments", async () => {
				for (const nodeEnv of ["development", "test"] as const) {
					const { app, close } = makeTestApp({
						nodeEnv: nodeEnv,
						authEnforce: true,
						allowedOrigins: ["https://clinic.example.com"],
					})
					try {
						const cookie = await loginAndGetCookie(app, "admin.user")
						const postRes = await app.handle(
							new Request("http://localhost/api/v1/clinic/items", {
								method: "POST",
								headers: {
									"content-type": "application/json",
									origin: "https://evil.example.net",
									cookie: cookie,
								},
								body: JSON.stringify({ name: "item" }),
							})
						)
						expect(postRes.status).toBe(200)
					} finally {
						close()
					}
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects absent, null, or disallowed Origin on /api/v1/auth/* in production even when AUTH_ENFORCE=false", async () => {
				const { app, close } = makeTestApp({
					nodeEnv: "production",
					authEnforce: false,
					allowedOrigins: ["https://clinic.example.com"],
				})
				try {
					for (const originHeader of [undefined, "null", "https://evil.example.net"]) {
						const headers = new Headers({ "content-type": "application/json" })
						if (originHeader !== undefined) {
							headers.set("origin", originHeader)
						}
						const loginRes = await app.handle(
							new Request("http://localhost/api/v1/auth/login", {
								method: "POST",
								headers: headers,
								body: JSON.stringify({ username: "admin.user", password: TEST_PASSWORD, remember_me: false }),
							})
						)
						expect(loginRes.status).toBe(403)
						expect(loginRes.headers.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains")
						expect(await loginRes.json()).toEqual({ error_message: "Forbidden" })

						const logoutRes = await app.handle(
							new Request("http://localhost/api/v1/auth/logout", {
								method: "POST",
								headers: originHeader !== undefined ? { origin: originHeader } : {},
							})
						)
						expect(logoutRes.status).toBe(403)
					}

					// Business routes do not enforce Origin while AUTH_ENFORCE=false
					const bizRes = await app.handle(
						new Request("http://localhost/api/v1/clinic/items", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ name: "soft-launch" }),
						})
					)
					expect(bizRes.status).toBe(200)
				} finally {
					close()
				}
			})

			test("rejects absent, null, or disallowed Origin across POST/PUT/PATCH/DELETE business routes in production when AUTH_ENFORCE=true", async () => {
				const { app, close } = makeTestApp({
					nodeEnv: "production",
					authEnforce: true,
					allowedOrigins: ["https://clinic.example.com"],
				})
				try {
					const cookie = await loginAndGetCookie(app, "admin.user", "https://clinic.example.com")

					for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
						const res = await app.handle(
							new Request(method === "POST" ? "http://localhost/api/v1/clinic/items" : "http://localhost/api/v1/clinic/items/1", {
								method: method,
								headers: {
									"content-type": "application/json",
									cookie: cookie,
									origin: "https://attacker.example.org",
								},
								body: method === "POST" ? JSON.stringify({ name: "x" }) : undefined,
							})
						)
						expect(res.status).toBe(403)
						expect(await res.json()).toEqual({ error_message: "Forbidden" })
					}
				} finally {
					close()
				}
			})

			test("rejects malformed or schema-invalid body with 400 before auth/Origin checks in onBeforeHandle", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "production", authEnforce: true })
				try {
					const malformed = await app.handle(
						new Request("http://localhost/api/v1/clinic/items", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: "{bad",
						})
					)
					expect(malformed.status).toBe(400)

					const invalidSchema = await app.handle(
						new Request("http://localhost/api/v1/auth/login", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ wrong: true }),
						})
					)
					expect(invalidSchema.status).toBe(400)
				} finally {
					close()
				}
			})

			test("includes Secure and Domain in production Clear-Cookie on guard 401", async () => {
				const { app, close } = makeTestApp({ nodeEnv: "production", authEnforce: true })
				try {
					const res = await app.handle(
						new Request("http://localhost/api/v1/clinic/ping", {
							headers: { cookie: "session_id=sess_bogus" },
						})
					)
					expect(res.status).toBe(401)
					expect(res.headers.get("set-cookie")).toBe("session_id=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure; Domain=.example.com")
				} finally {
					close()
				}
			})
		})

		describe("Exception cases", () => {
			test("returns 499 on RequestAbortedError and 500 with security headers on UnexpectedError in guard", async () => {
				const makeGuardedApp = (authenticator: SessionAuthenticator) =>
					createApp({
						nodeEnv: "production",
						corsOrigins: ["https://clinic.example.com"],
						authGuard: {
							nodeEnv: "production",
							authEnforce: true,
							allowedOrigins: ["https://clinic.example.com"],
							cookieOptions: { secure: true, domain: ".example.com" },
							authenticateSession: authenticator,
						},
					}).use(new Elysia({ name: "exc-biz" }).use(newAuthPlugin()).get("/api/v1/clinic/ping", () => ({ ok: true })))

				const abortApp = makeGuardedApp({
					execute: async () => err(new RequestAbortedError("aborted", null)),
				})
				const abortRes = await abortApp.handle(new Request("http://localhost/api/v1/clinic/ping", { headers: { cookie: "session_id=sess_any" } }))
				expect(abortRes.status).toBe(499)
				expect(abortRes.headers.get("x-content-type-options")).toBe("nosniff")

				const errorApp = makeGuardedApp({
					execute: async () => err(new UnexpectedError("boom", new Error("cache down"))),
				})
				const errRes = await errorApp.handle(new Request("http://localhost/api/v1/clinic/ping", { headers: { cookie: "session_id=sess_any" } }))
				expect(errRes.status).toBe(500)
				expect(errRes.headers.get("x-content-type-options")).toBe("nosniff")
				expect(await errRes.json()).toEqual({ error_message: "Internal Server Error" })
			})
		})
	})
})
