import { getLogger } from "@logtape/logtape"
import { Elysia } from "elysia"

import { type AppError, RequestAbortedError, UnauthorizedError } from "src/core/errors"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import { extractClientIp } from "src/shared/http/client-ip"
import type { ErrorResponseBody } from "src/shared/http/error-plugin"
import { type SessionCookieOptions, formatClearSessionCookie, formatSetSessionCookie, parseSessionCookie } from "src/shared/http/session-cookie"
import { type AuthMeResponse, LoginBodySchema } from "./contracts"
import { getSessionCookieMaxAge } from "./domain/session.domain"
import type { LoginUseCase } from "./use-case/command/login/login.service"
import type { LogoutUseCase } from "./use-case/command/logout/logout.service"
import type { GetCurrentUserUseCase } from "./use-case/query/get-current-user/get-current-user.service"

export type AuthRoutesDeps = {
	readonly loginService: LoginUseCase
	readonly logoutService: LogoutUseCase
	readonly getCurrentUserService: GetCurrentUserUseCase
	readonly cookieOptions: SessionCookieOptions
}

const logger = getLogger(["app", "auth"])

function handleAbortOrUnexpected(error: AppError, set: { status?: number | string }): ErrorResponseBody {
	if (error instanceof RequestAbortedError) {
		logger.warn("Auth request aborted by client")
		set.status = 499
		return { error_message: "Client disconnected" }
	}

	logger.error("Unexpected error during auth request ({errorCode}): {reason}", {
		errorCode: error.code,
		reason: error.message,
	})
	set.status = 500
	return { error_message: "Internal Server Error" }
}

export function createAuthRoutes(deps: AuthRoutesDeps) {
	return new Elysia({ name: "auth-routes", normalize: false })
		.use(newAuthPlugin())
		.post(
			"/api/v1/auth/login",
			async ({ body, set, request, ctx }): Promise<ErrorResponseBody | null> => {
				const parsedCookie = parseSessionCookie(request.headers.get("cookie"))
				const ipAddress = extractClientIp(request.headers)
				const userAgent = request.headers.get("user-agent") ?? ""

				const result = await deps.loginService.execute(ctx, {
					username: body.username,
					password: body.password,
					rememberMe: body.remember_me ?? false,
					existingRawToken: parsedCookie.present ? parsedCookie.value : null,
					ipAddress: ipAddress,
					userAgent: userAgent,
				})

				return result.match<ErrorResponseBody | null>(
					(created) => {
						set.headers["set-cookie"] = formatSetSessionCookie(created.rawToken, getSessionCookieMaxAge(created.rememberMe), deps.cookieOptions)
						set.status = 204
						return null
					},
					(error) => {
						if (error instanceof UnauthorizedError) {
							set.status = 401
							return { error_message: error.message }
						}
						return handleAbortOrUnexpected(error, set)
					}
				)
			},
			{ body: LoginBodySchema }
		)
		.post("/api/v1/auth/logout", async ({ set, request, ctx }): Promise<ErrorResponseBody | null> => {
			const parsedCookie = parseSessionCookie(request.headers.get("cookie"))
			const ipAddress = extractClientIp(request.headers)

			const result = await deps.logoutService.execute(ctx, {
				rawToken: parsedCookie.present ? parsedCookie.value : null,
				ipAddress: ipAddress,
			})

			return result.match<ErrorResponseBody | null>(
				() => {
					set.headers["set-cookie"] = formatClearSessionCookie(deps.cookieOptions)
					set.status = 204
					return null
				},
				(error) => handleAbortOrUnexpected(error, set)
			)
		})
		.get("/api/v1/auth/me", async ({ set, request, ctx }): Promise<AuthMeResponse | ErrorResponseBody> => {
			const parsedCookie = parseSessionCookie(request.headers.get("cookie"))

			const result = await deps.getCurrentUserService.execute(ctx, {
				rawToken: parsedCookie.present ? parsedCookie.value : null,
			})

			return result.match<AuthMeResponse | ErrorResponseBody>(
				(user) => ({
					user: {
						id: user.id,
						username: user.username,
						full_name: user.fullName,
						role: user.role,
					},
				}),
				(error) => {
					if (error instanceof UnauthorizedError) {
						if (parsedCookie.present) {
							set.headers["set-cookie"] = formatClearSessionCookie(deps.cookieOptions)
						}
						set.status = 401
						return { error_message: "Unauthorized" }
					}
					return handleAbortOrUnexpected(error, set)
				}
			)
		})
}

export type AuthRoutes = ReturnType<typeof createAuthRoutes>
