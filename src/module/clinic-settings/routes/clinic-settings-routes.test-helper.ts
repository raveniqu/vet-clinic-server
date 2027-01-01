import { err } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import { createServiceCatalogsRoutes } from "./service-catalogs.routes"
import { createServiceCategoriesRoutes } from "./service-categories.routes"
import { createServicePricesRoutes } from "./service-prices.routes"

const unusedStubError = () => err(new UnexpectedError("Unused route stub in test", null))

export const unusedServiceCategoriesRoutes = createServiceCategoriesRoutes({
	listServiceCategoriesService: { execute: async () => unusedStubError() },
	createServiceCategoryService: { execute: async () => unusedStubError() },
	updateServiceCategoryService: { execute: async () => unusedStubError() },
	reorderServiceCategoriesService: { execute: async () => unusedStubError() },
	deleteServiceCategoryService: { execute: async () => unusedStubError() },
})

export const unusedServiceCatalogsRoutes = createServiceCatalogsRoutes({
	listServiceCatalogsService: { execute: async () => unusedStubError() },
	getServiceCatalogService: { execute: async () => unusedStubError() },
	createServiceCatalogService: { execute: async () => unusedStubError() },
	updateServiceCatalogService: { execute: async () => unusedStubError() },
})

export const unusedServicePricesRoutes = createServicePricesRoutes({
	listServicePricesService: { execute: async () => unusedStubError() },
	createServicePriceService: { execute: async () => unusedStubError() },
	updateServicePriceService: { execute: async () => unusedStubError() },
	transitionServicePriceStatusService: { execute: async () => unusedStubError() },
})
