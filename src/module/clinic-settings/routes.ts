import { Elysia } from "elysia"

import type { ClinicBusinessHoursRoutes } from "./routes/clinic-business-hours.routes"
import type { ClinicProfileRoutes } from "./routes/clinic-profile.routes"
import type { ServiceCatalogsRoutes } from "./routes/service-catalogs.routes"
import type { ServiceCategoriesRoutes } from "./routes/service-categories.routes"
import type { ServicePricesRoutes } from "./routes/service-prices.routes"

export type ClinicSettingsRoutesDeps = {
	readonly profileRoutes: ClinicProfileRoutes
	readonly businessHoursRoutes: ClinicBusinessHoursRoutes
	readonly serviceCategoriesRoutes?: ServiceCategoriesRoutes
	readonly serviceCatalogsRoutes?: ServiceCatalogsRoutes
	readonly servicePricesRoutes?: ServicePricesRoutes
}

export function createClinicSettingsRoutes(deps: ClinicSettingsRoutesDeps) {
	const base = new Elysia({ name: "clinic-settings-routes", normalize: false }).use(deps.profileRoutes).use(deps.businessHoursRoutes)
	const withCategories = deps.serviceCategoriesRoutes !== undefined ? base.use(deps.serviceCategoriesRoutes) : base
	const withCatalogs = deps.serviceCatalogsRoutes !== undefined ? withCategories.use(deps.serviceCatalogsRoutes) : withCategories
	return deps.servicePricesRoutes !== undefined ? withCatalogs.use(deps.servicePricesRoutes) : withCatalogs
}

export type ClinicSettingsRoutes = ReturnType<typeof createClinicSettingsRoutes>
