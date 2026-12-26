import { Elysia } from "elysia"

import type { ClinicBusinessHoursRoutes } from "./routes/clinic-business-hours.routes"
import type { ClinicProfileRoutes } from "./routes/clinic-profile.routes"
import type { ServiceCatalogsRoutes } from "./routes/service-catalogs.routes"
import type { ServiceCategoriesRoutes } from "./routes/service-categories.routes"
import type { ServicePricesRoutes } from "./routes/service-prices.routes"

export type ClinicSettingsRoutesDeps = {
	readonly profileRoutes: ClinicProfileRoutes
	readonly businessHoursRoutes: ClinicBusinessHoursRoutes
	readonly serviceCategoriesRoutes: ServiceCategoriesRoutes
	readonly serviceCatalogsRoutes: ServiceCatalogsRoutes
	readonly servicePricesRoutes: ServicePricesRoutes
}

export function createClinicSettingsRoutes(deps: ClinicSettingsRoutesDeps) {
	return new Elysia({ name: "clinic-settings-routes", normalize: false })
		.use(deps.profileRoutes)
		.use(deps.businessHoursRoutes)
		.use(deps.serviceCategoriesRoutes)
		.use(deps.serviceCatalogsRoutes)
		.use(deps.servicePricesRoutes)
}

export type ClinicSettingsRoutes = ReturnType<typeof createClinicSettingsRoutes>
