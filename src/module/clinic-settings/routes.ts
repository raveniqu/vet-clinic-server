import { Elysia } from "elysia"

import type { ClinicBusinessHoursRoutes } from "./routes/clinic-business-hours.routes"
import type { ClinicProfileRoutes } from "./routes/clinic-profile.routes"
import type { ServiceCatalogsRoutes } from "./routes/service-catalogs.routes"
import type { ServiceCategoriesRoutes } from "./routes/service-categories.routes"

export type ClinicSettingsRoutesDeps = {
	readonly profileRoutes: ClinicProfileRoutes
	readonly businessHoursRoutes: ClinicBusinessHoursRoutes
	readonly serviceCategoriesRoutes?: ServiceCategoriesRoutes
	readonly serviceCatalogsRoutes?: ServiceCatalogsRoutes
}

export function createClinicSettingsRoutes(deps: ClinicSettingsRoutesDeps) {
	const base = new Elysia({ name: "clinic-settings-routes", normalize: false }).use(deps.profileRoutes).use(deps.businessHoursRoutes)
	const withCategories = deps.serviceCategoriesRoutes !== undefined ? base.use(deps.serviceCategoriesRoutes) : base
	return deps.serviceCatalogsRoutes !== undefined ? withCategories.use(deps.serviceCatalogsRoutes) : withCategories
}

export type ClinicSettingsRoutes = ReturnType<typeof createClinicSettingsRoutes>
