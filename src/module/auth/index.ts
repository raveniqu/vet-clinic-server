import type { Clock } from "src/core/clock"
import type { PresetStaffUserConfig } from "src/shared/config/env"
import type { SessionCookieOptions } from "src/shared/http/session-cookie"
import { BunPasswordHasher } from "./bun-password-hasher"
import { CryptoTokenGenerator } from "./crypto-token-generator"
import { EnvUserStore } from "./repository/env-user.store"
import { NodeCacheSessionStore } from "./repository/node-cache-session.store"
import { type AuthRoutes, createAuthRoutes } from "./routes"
import { AuthenticateSessionService, type AuthenticateSessionUseCase } from "./use-case/command/authenticate-session/authenticate-session.service"
import { LoginService } from "./use-case/command/login/login.service"
import { LogoutService } from "./use-case/command/logout/logout.service"
import { GetCurrentUserService } from "./use-case/query/get-current-user/get-current-user.service"

export type AuthModuleDeps = {
	readonly users: readonly PresetStaffUserConfig[]
	readonly clock: Clock
	readonly cookieOptions: SessionCookieOptions
	readonly maxSessions?: number
}

const DEFAULT_MAX_SESSIONS = 5000

export function createAuthModule(deps: AuthModuleDeps): {
	readonly routes: AuthRoutes
	readonly authenticateSession: AuthenticateSessionUseCase
	readonly close: () => void
} {
	const userStore = new EnvUserStore(deps.users)
	const sessionStore = new NodeCacheSessionStore({ maxKeys: deps.maxSessions ?? DEFAULT_MAX_SESSIONS })
	const passwordHasher = new BunPasswordHasher()
	const tokenGenerator = new CryptoTokenGenerator()

	const loginService = new LoginService(userStore, sessionStore, passwordHasher, tokenGenerator, deps.clock)
	const logoutService = new LogoutService(sessionStore, tokenGenerator)
	const authenticateSessionService = new AuthenticateSessionService(sessionStore, tokenGenerator, deps.clock)
	const getCurrentUserService = new GetCurrentUserService(authenticateSessionService, userStore, sessionStore, tokenGenerator)

	const routes = createAuthRoutes({
		loginService: loginService,
		logoutService: logoutService,
		getCurrentUserService: getCurrentUserService,
		cookieOptions: deps.cookieOptions,
	})

	return {
		routes: routes,
		authenticateSession: authenticateSessionService,
		close: () => sessionStore.close(),
	}
}

export type { AuthRoutes }
