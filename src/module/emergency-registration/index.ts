import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import { CryptoRandomLettersGenerator } from "src/core/random-letters"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import type { EmergencyRegistrationUnitOfWorkRepos } from "./domain/emergency-registration.repo"
import { PgEmergencyRegistrationRepository } from "./repository/pg-emergency-registration.repo"
import { type EmergencyRegistrationRoutes, createEmergencyRegistrationRoutes } from "./routes"
import { RegisterEmergencyService } from "./use-case/command/register-emergency/register-emergency.service"

export type EmergencyRegistrationModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly clock: Clock
}

export function createEmergencyRegistrationModule(deps: EmergencyRegistrationModuleDeps) {
	const uow = new KyselyUnitOfWork<EmergencyRegistrationUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		emergencyRegistrations: new PgEmergencyRegistrationRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	const randomLetters = new CryptoRandomLettersGenerator()
	const registerEmergencyService = new RegisterEmergencyService(uow, deps.clock, randomLetters)
	const routes = createEmergencyRegistrationRoutes({
		registerEmergencyService: registerEmergencyService,
	})

	return { routes: routes }
}

export type { EmergencyRegistrationRoutes }
