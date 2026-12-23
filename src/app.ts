import { Elysia } from "elysia"

import type { AuthRoutes } from "src/module/auth"
import type { ClinicSettingsRoutes } from "src/module/clinic-settings"
import type { EmergencyRegistrationRoutes } from "src/module/emergency-registration"
import type { OwnerRoutes } from "src/module/owner"
import type { PetRoutes } from "src/module/pet"
import type { AppEnvConfig } from "src/shared/config/env"
import { type AuthGuardDeps, newAuthPlugin } from "src/shared/http/auth-plugin"
import { newErrorPlugin } from "src/shared/http/error-plugin"
import { newHealthPlugin } from "src/shared/http/health-plugin"
import { newLoggerPlugin } from "src/shared/http/logger-plugin"
import { newSecurityPlugin } from "src/shared/http/security-plugin"

type CreateAppDeps = {
	readonly nodeEnv: AppEnvConfig["NODE_ENV"]
	readonly corsOrigins: string[]
	readonly authGuard?: AuthGuardDeps
	readonly authRoutes?: AuthRoutes
	readonly ownerRoutes?: OwnerRoutes
	readonly petRoutes?: PetRoutes
	readonly emergencyRegistrationRoutes?: EmergencyRegistrationRoutes
	readonly clinicSettingsRoutes?: ClinicSettingsRoutes
}

export function createApp(deps: CreateAppDeps) {
	const base = new Elysia({ name: "api", normalize: false })
		.use(newLoggerPlugin())
		.use(newSecurityPlugin({ nodeEnv: deps.nodeEnv, allowedOrigins: deps.corsOrigins }))
		.use(newErrorPlugin())
		.use(newAuthPlugin(deps.authGuard))
		.use(newHealthPlugin())

	const withAuth = deps.authRoutes !== undefined ? base.use(deps.authRoutes) : base
	const withOwner = deps.ownerRoutes !== undefined ? withAuth.use(deps.ownerRoutes) : withAuth
	const withPet = deps.petRoutes !== undefined ? withOwner.use(deps.petRoutes) : withOwner
	const withEmergency = deps.emergencyRegistrationRoutes !== undefined ? withPet.use(deps.emergencyRegistrationRoutes) : withPet
	return deps.clinicSettingsRoutes !== undefined ? withEmergency.use(deps.clinicSettingsRoutes) : withEmergency
}
