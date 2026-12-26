import type { Kysely } from "kysely"

import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import type { ClinicBusinessHoursUnitOfWorkRepos } from "./domain/clinic-business-hours.repo"
import type { ClinicProfileUnitOfWorkRepos } from "./domain/clinic-profile.repo"
import type { ServiceCategoryUnitOfWorkRepos } from "./domain/service-category.repo"
import { PgClinicBusinessHoursReadRepository } from "./repository/pg-clinic-business-hours-read.repo"
import { PgClinicBusinessHoursRepository } from "./repository/pg-clinic-business-hours.repo"
import { PgClinicProfileReadRepository } from "./repository/pg-clinic-profile-read.repo"
import { PgClinicProfileRepository } from "./repository/pg-clinic-profile.repo"
import { PgServiceCategoriesReadRepository } from "./repository/pg-service-categories-read.repo"
import { PgServiceCategoriesRepository } from "./repository/pg-service-categories.repo"
import { type ClinicSettingsRoutes, createClinicSettingsRoutes } from "./routes"
import { createClinicBusinessHoursRoutes } from "./routes/clinic-business-hours.routes"
import { createClinicProfileRoutes } from "./routes/clinic-profile.routes"
import { createServiceCategoriesRoutes } from "./routes/service-categories.routes"
import { CreateServiceCategoryService } from "./use-case/command/create-service-category/create-service-category.service"
import { UpdateClinicBusinessHoursService } from "./use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import { UpdateClinicProfileService } from "./use-case/command/update-clinic-profile/update-clinic-profile.service"
import { UpdateServiceCategoryService } from "./use-case/command/update-service-category/update-service-category.service"
import { GetClinicBusinessHoursService } from "./use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import { GetClinicProfileService } from "./use-case/query/get-clinic-profile/get-clinic-profile.service"
import { ListServiceCategoriesService } from "./use-case/query/list-service-categories/list-service-categories.service"

export type ClinicSettingsModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
}

export function createClinicSettingsModule(deps: ClinicSettingsModuleDeps) {
	const profileUow = new KyselyUnitOfWork<ClinicProfileUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		clinicProfiles: new PgClinicProfileRepository(tx),
	}))
	const clinicProfileReadRepo = new PgClinicProfileReadRepository(deps.roDb)
	const profileRoutes = createClinicProfileRoutes({
		getClinicProfileService: new GetClinicProfileService(clinicProfileReadRepo),
		updateClinicProfileService: new UpdateClinicProfileService(profileUow),
	})

	const businessHoursUow = new KyselyUnitOfWork<ClinicBusinessHoursUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		clinicBusinessHours: new PgClinicBusinessHoursRepository(tx),
	}))
	const clinicBusinessHoursReadRepo = new PgClinicBusinessHoursReadRepository(deps.roDb)
	const businessHoursRoutes = createClinicBusinessHoursRoutes({
		getClinicBusinessHoursService: new GetClinicBusinessHoursService(clinicBusinessHoursReadRepo),
		updateClinicBusinessHoursService: new UpdateClinicBusinessHoursService(businessHoursUow),
	})

	const serviceCategoriesUow = new KyselyUnitOfWork<ServiceCategoryUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		serviceCategories: new PgServiceCategoriesRepository(tx),
	}))
	const serviceCategoriesReadRepo = new PgServiceCategoriesReadRepository(deps.roDb)
	const serviceCategoriesRoutes = createServiceCategoriesRoutes({
		listServiceCategoriesService: new ListServiceCategoriesService(serviceCategoriesReadRepo),
		createServiceCategoryService: new CreateServiceCategoryService(serviceCategoriesUow),
		updateServiceCategoryService: new UpdateServiceCategoryService(serviceCategoriesUow),
	})

	const routes = createClinicSettingsRoutes({
		profileRoutes: profileRoutes,
		businessHoursRoutes: businessHoursRoutes,
		serviceCategoriesRoutes: serviceCategoriesRoutes,
	})

	return { routes: routes }
}

export type { ClinicSettingsRoutes }
