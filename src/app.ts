import { Elysia } from "elysia"

import type { EmergencyRegistrationRoutes } from "src/module/emergency-registration"
import type { OwnerRoutes } from "src/module/owner"
import type { PetRoutes } from "src/module/pet"
import type { AppEnvConfig } from "src/shared/config/env"
import { newAuthPlugin } from "src/shared/http/auth-plugin"
import { newErrorPlugin } from "src/shared/http/error-plugin"
import { newHealthPlugin } from "src/shared/http/health-plugin"
import { newLoggerPlugin } from "src/shared/http/logger-plugin"
import { newSecurityPlugin } from "src/shared/http/security-plugin"

type CreateAppDeps = {
	readonly nodeEnv: AppEnvConfig["NODE_ENV"]
	readonly corsOrigins: string[]
	readonly ownerRoutes?: OwnerRoutes
	readonly petRoutes?: PetRoutes
	readonly emergencyRegistrationRoutes?: EmergencyRegistrationRoutes
}

export function createApp(deps: CreateAppDeps) {
	const base = new Elysia({ name: "api", normalize: false })
		.use(newLoggerPlugin())
		.use(newSecurityPlugin({ nodeEnv: deps.nodeEnv, allowedOrigins: deps.corsOrigins }))
		.use(newErrorPlugin())
		.use(newAuthPlugin())
		.use(newHealthPlugin())

	const withOwner = deps.ownerRoutes !== undefined ? base.use(deps.ownerRoutes) : base
	const withPet = deps.petRoutes !== undefined ? withOwner.use(deps.petRoutes) : withOwner
	return deps.emergencyRegistrationRoutes !== undefined ? withPet.use(deps.emergencyRegistrationRoutes) : withPet
}
