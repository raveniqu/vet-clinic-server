import { Elysia } from "elysia"

import type { ClinicBusinessHoursRoutes } from "./routes/clinic-business-hours.routes"
import type { ClinicProfileRoutes } from "./routes/clinic-profile.routes"
import type { ServiceCategoriesRoutes } from "./routes/service-categories.routes"

export type ClinicSettingsRoutesDeps = {
	readonly profileRoutes: ClinicProfileRoutes
	readonly businessHoursRoutes: ClinicBusinessHoursRoutes
	readonly serviceCategoriesRoutes?: ServiceCategoriesRoutes
}

export function createClinicSettingsRoutes(deps: ClinicSettingsRoutesDeps) {
	const base = new Elysia({ name: "clinic-settings-routes", normalize: false }).use(deps.profileRoutes).use(deps.businessHoursRoutes)
	return deps.serviceCategoriesRoutes !== undefined ? base.use(deps.serviceCategoriesRoutes) : base
}

export type ClinicSettingsRoutes = ReturnType<typeof createClinicSettingsRoutes>
