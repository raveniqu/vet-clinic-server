import type { Clock } from "src/core/clock"
import type { PresetStaffUserConfig } from "src/shared/config/env"
import type { SessionCookieOptions } from "src/shared/http/session-cookie"
import { BunPasswordHasher } from "./bun-password-hasher"
import { CryptoTokenGenerator } from "./crypto-token-generator"
import { SessionNodeCacheRepository } from "./repository/session-node-cache.repo"
import { UserInMemoryRepository } from "./repository/user-in-memory.repo"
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
	const userRepository = new UserInMemoryRepository(deps.users)
	const sessionRepository = new SessionNodeCacheRepository({ maxKeys: deps.maxSessions ?? DEFAULT_MAX_SESSIONS })
	const passwordHasher = new BunPasswordHasher()
	const tokenGenerator = new CryptoTokenGenerator()

	const loginService = new LoginService(userRepository, sessionRepository, passwordHasher, tokenGenerator, deps.clock)
	const logoutService = new LogoutService(sessionRepository, tokenGenerator)
	const authenticateSessionService = new AuthenticateSessionService(sessionRepository, tokenGenerator, deps.clock)
	const getCurrentUserService = new GetCurrentUserService(authenticateSessionService, userRepository, sessionRepository, tokenGenerator)

	const routes = createAuthRoutes({
		loginService: loginService,
		logoutService: logoutService,
		getCurrentUserService: getCurrentUserService,
		cookieOptions: deps.cookieOptions,
	})

	return {
		routes: routes,
		authenticateSession: authenticateSessionService,
		close: () => sessionRepository.close(),
	}
}

export type { AuthRoutes }
