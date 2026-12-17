import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"
import type { Result } from "neverthrow"

import { RequestAbortedError, UnauthorizedError, type UnexpectedError } from "src/core/errors"
import type { AuthenticatedActor, RequestContext } from "src/core/request-context"
import type { AppEnvConfig } from "src/shared/config/env"
import { extractClientIp } from "src/shared/http/client-ip"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { type SessionCookieOptions, formatClearSessionCookie, parseSessionCookie } from "src/shared/http/session-cookie"

export type SessionAuthenticator = {
	execute(ctx: RequestContext, req: { readonly rawToken: string }): Promise<Result<AuthenticatedActor, UnauthorizedError | RequestAbortedError | UnexpectedError>>
}

export type AuthGuardDeps = {
	readonly nodeEnv: AppEnvConfig["NODE_ENV"]
	readonly authEnforce: boolean
	readonly allowedOrigins: readonly string[]
	readonly cookieOptions: SessionCookieOptions
	readonly authenticateSession: SessionAuthenticator
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])
const logger = getLogger(["app", "auth"])

function normalizePathname(pathname: string): string {
	if (pathname.length > 1 && pathname.endsWith("/")) {
		return pathname.slice(0, -1)
	}
	return pathname
}

function isPublicAllowlisted(method: string, normalizedPath: string): boolean {
	if ((method === "GET" || method === "HEAD") && normalizedPath === "/api/v1/health") {
		return true
	}
	if (method === "POST" && (normalizedPath === "/api/v1/auth/login" || normalizedPath === "/api/v1/auth/logout")) {
		return true
	}
	return false
}

export function newAuthPlugin(guard?: AuthGuardDeps) {
	const base = new Elysia({ name: "auth-context" }).derive({ as: "global" }, ({ request }) => {
		const ctx: RequestContext = { signal: request.signal, actor: null }
		return { ctx: ctx }
	})

	if (guard === undefined) {
		return base
	}

	const allowedOriginSet = new Set(guard.allowedOrigins)

	return base.onBeforeHandle({ as: "global" }, async (context): Promise<ErrorResponseBody | undefined> => {
		const method = context.request.method.toUpperCase()
		const normalizedPath = normalizePathname(new URL(context.request.url).pathname)

		if (guard.nodeEnv === "production" && STATE_CHANGING_METHODS.has(method)) {
			const csrfActive = normalizedPath.startsWith("/api/v1/auth/") || guard.authEnforce
			if (csrfActive) {
				const origin = context.request.headers.get("origin")
				if (origin === null || origin === "null" || !allowedOriginSet.has(origin)) {
					context.set.status = 403
					return { error_message: "Forbidden" }
				}
			}
		}

		if (isPublicAllowlisted(method, normalizedPath)) {
			return undefined
		}

		const mustEnforce = guard.authEnforce || ((method === "GET" || method === "HEAD") && normalizedPath === "/api/v1/auth/me")
		const parsedCookie = parseSessionCookie(context.request.headers.get("cookie"))

		if (!parsedCookie.present) {
			if (mustEnforce) {
				context.set.status = 401
				return { error_message: "Unauthorized" }
			}

			logger.info("auth_soft_bypass", {
				event: "auth_soft_bypass",
				method: method,
				path: normalizedPath,
				ip: extractClientIp(context.request.headers),
			})
			return undefined
		}

		const authRes = await guard.authenticateSession.execute(context.ctx, { rawToken: parsedCookie.value })
		if (authRes.isOk()) {
			;(context as { ctx: RequestContext }).ctx = {
				signal: context.request.signal,
				actor: authRes.value,
			}
			return undefined
		}

		const error = authRes.error
		if (error instanceof UnauthorizedError) {
			context.set.headers["set-cookie"] = formatClearSessionCookie(guard.cookieOptions)
			context.set.status = 401
			return { error_message: "Unauthorized" }
		}

		if (error instanceof RequestAbortedError) {
			logger.warn("Auth guard aborted by client")
			context.set.status = 499
			return { error_message: "Client disconnected" }
		}

		logger.error("Unexpected error in auth guard ({errorCode}): {reason}", {
			errorCode: error.code,
			reason: error.message,
		})
		context.set.status = 500
		return { error_message: "Internal Server Error" }
	})
}
