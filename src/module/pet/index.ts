import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgPetWeightReadRepository } from "./repository/pg-pet-weight-read.repo"
import { PgPetWeightRepository } from "./repository/pg-pet-weight.repo"
import { type PetRoutes, createPetRoutes } from "./routes"
import { createPetReadRoutes } from "./routes/pet-read.routes"
import { createPetSpeciesRoutes } from "./routes/pet-species.routes"
import { createPetWeightRoutes } from "./routes/pet-weight.routes"
import { createPetWriteRoutes } from "./routes/pet-write.routes"
import { type RecordPetWeightRepos, RecordPetWeightService } from "./use-case/command/record-pet-weight/record-pet-weight.service"
import { ListPetWeightsService } from "./use-case/query/list-pet-weights/list-pet-weights.service"

export type PetModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
	readonly clock: Clock
}

export function createPetModule(deps: PetModuleDeps) {
	const weightUow = new KyselyUnitOfWork<RecordPetWeightRepos>(deps.rwDb, (tx) => ({
		petWeights: new PgPetWeightRepository(tx),
	}))
	const petWeightReadRepo = new PgPetWeightReadRepository(deps.roDb)
	const recordPetWeightService = new RecordPetWeightService(weightUow, deps.clock)
	const listPetWeightsService = new ListPetWeightsService(petWeightReadRepo)

	const routes = createPetRoutes({
		speciesRoutes: createPetSpeciesRoutes(),
		readRoutes: createPetReadRoutes(),
		writeRoutes: createPetWriteRoutes(),
		weightRoutes: createPetWeightRoutes({
			listPetWeightsService: listPetWeightsService,
			recordPetWeightService: recordPetWeightService,
		}),
	})

	return { routes: routes }
}

export type { PetRoutes }
