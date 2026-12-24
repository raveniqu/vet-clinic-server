import { Elysia } from "elysia"

import type { ClinicBusinessHoursRoutes } from "./routes/clinic-business-hours.routes"
import type { ClinicProfileRoutes } from "./routes/clinic-profile.routes"

export type ClinicSettingsRoutesDeps = {
	readonly profileRoutes: ClinicProfileRoutes
	readonly businessHoursRoutes: ClinicBusinessHoursRoutes
}

export function createClinicSettingsRoutes(deps: ClinicSettingsRoutesDeps) {
	return new Elysia({ name: "clinic-settings-routes", normalize: false }).use(deps.profileRoutes).use(deps.businessHoursRoutes)
}

export type ClinicSettingsRoutes = ReturnType<typeof createClinicSettingsRoutes>
