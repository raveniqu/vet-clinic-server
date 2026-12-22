import type { Kysely } from "kysely"

import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import type { ClinicProfileUnitOfWorkRepos } from "./domain/clinic-profile.repo"
import { PgClinicProfileReadRepository } from "./repository/pg-clinic-profile-read.repo"
import { PgClinicProfileRepository } from "./repository/pg-clinic-profile.repo"
import { type ClinicSettingsRoutes, createClinicSettingsRoutes } from "./routes"
import { UpdateClinicProfileService } from "./use-case/command/update-clinic-profile/update-clinic-profile.service"
import { GetClinicProfileService } from "./use-case/query/get-clinic-profile/get-clinic-profile.service"

export type ClinicSettingsModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
}

export function createClinicSettingsModule(deps: ClinicSettingsModuleDeps) {
	const uow = new KyselyUnitOfWork<ClinicProfileUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		clinicProfiles: new PgClinicProfileRepository(tx),
	}))
	const clinicProfileReadRepo = new PgClinicProfileReadRepository(deps.roDb)
	const getClinicProfileService = new GetClinicProfileService(clinicProfileReadRepo)
	const updateClinicProfileService = new UpdateClinicProfileService(uow)
	const routes = createClinicSettingsRoutes({
		getClinicProfileService: getClinicProfileService,
		updateClinicProfileService: updateClinicProfileService,
	})

	return { routes: routes }
}

export type { ClinicSettingsRoutes }
