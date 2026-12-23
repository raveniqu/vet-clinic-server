import type { Kysely } from "kysely"

import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import type { ClinicBusinessHoursUnitOfWorkRepos } from "./domain/clinic-business-hours.repo"
import type { ClinicProfileUnitOfWorkRepos } from "./domain/clinic-profile.repo"
import { PgClinicBusinessHoursReadRepository } from "./repository/pg-clinic-business-hours-read.repo"
import { PgClinicBusinessHoursRepository } from "./repository/pg-clinic-business-hours.repo"
import { PgClinicProfileReadRepository } from "./repository/pg-clinic-profile-read.repo"
import { PgClinicProfileRepository } from "./repository/pg-clinic-profile.repo"
import { type ClinicSettingsRoutes, createClinicSettingsRoutes } from "./routes"
import { createClinicBusinessHoursRoutes } from "./routes/clinic-business-hours.routes"
import { createClinicProfileRoutes } from "./routes/clinic-profile.routes"
import { UpdateClinicBusinessHoursService } from "./use-case/command/update-clinic-business-hours/update-clinic-business-hours.service"
import { UpdateClinicProfileService } from "./use-case/command/update-clinic-profile/update-clinic-profile.service"
import { GetClinicBusinessHoursService } from "./use-case/query/get-clinic-business-hours/get-clinic-business-hours.service"
import { GetClinicProfileService } from "./use-case/query/get-clinic-profile/get-clinic-profile.service"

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

	const routes = createClinicSettingsRoutes({
		profileRoutes: profileRoutes,
		businessHoursRoutes: businessHoursRoutes,
	})

	return { routes: routes }
}

export type { ClinicSettingsRoutes }
