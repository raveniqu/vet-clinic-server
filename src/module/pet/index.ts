import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import type { DB } from "src/shared/db/generated/db"
import { PgPetReadRepository } from "./repository/pg-pet-read.repo"
import { type PetRoutes, createPetRoutes } from "./routes"
import { createPetReadRoutes } from "./routes/pet-read.routes"
import { createPetSpeciesRoutes } from "./routes/pet-species.routes"
import { createPetWeightRoutes } from "./routes/pet-weight.routes"
import { createPetWriteRoutes } from "./routes/pet-write.routes"
import { GetPetByIdService } from "./use-case/query/get-pet-by-id/get-pet-by-id.service"
import { GetPetStatisticsService } from "./use-case/query/get-pet-statistics/get-pet-statistics.service"
import { ListPetsService } from "./use-case/query/list-pets/list-pets.service"

export type PetModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
	readonly clock: Clock
}

export function createPetModule(deps: PetModuleDeps) {
	const petReadRepo = new PgPetReadRepository(deps.roDb)
	const listPetsService = new ListPetsService(petReadRepo)
	const getPetStatisticsService = new GetPetStatisticsService(petReadRepo)
	const getPetByIdService = new GetPetByIdService(petReadRepo)

	const routes = createPetRoutes({
		speciesRoutes: createPetSpeciesRoutes(),
		readRoutes: createPetReadRoutes({
			listPetsService: listPetsService,
			getPetStatisticsService: getPetStatisticsService,
			getPetByIdService: getPetByIdService,
		}),
		writeRoutes: createPetWriteRoutes(),
		weightRoutes: createPetWeightRoutes(),
	})

	return { routes: routes }
}

export type { PetRoutes }
