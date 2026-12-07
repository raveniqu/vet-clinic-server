import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import type { DB } from "src/shared/db/generated/db"
import { PgPetSpeciesReadRepository } from "./repository/pg-pet-species-read.repo"
import { PgPetSpeciesRepository } from "./repository/pg-pet-species.repo"
import { type PetRoutes, createPetRoutes } from "./routes"
import { createPetReadRoutes } from "./routes/pet-read.routes"
import { createPetSpeciesRoutes } from "./routes/pet-species.routes"
import { createPetWeightRoutes } from "./routes/pet-weight.routes"
import { createPetWriteRoutes } from "./routes/pet-write.routes"
import { CreatePetBreedService } from "./use-case/command/create-pet-breed/create-pet-breed.service"
import { CreatePetSpeciesService } from "./use-case/command/create-pet-species/create-pet-species.service"
import { ListPetBreedsService } from "./use-case/query/list-pet-breeds/list-pet-breeds.service"
import { ListPetSpeciesService } from "./use-case/query/list-pet-species/list-pet-species.service"

export type PetModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
	readonly clock: Clock
}

export function createPetModule(deps: PetModuleDeps) {
	const petSpeciesRepo = new PgPetSpeciesRepository(deps.rwDb)
	const petSpeciesReadRepo = new PgPetSpeciesReadRepository(deps.roDb)

	const speciesRoutes = createPetSpeciesRoutes({
		listPetSpeciesService: new ListPetSpeciesService(petSpeciesReadRepo),
		createPetSpeciesService: new CreatePetSpeciesService(petSpeciesRepo),
		listPetBreedsService: new ListPetBreedsService(petSpeciesReadRepo),
		createPetBreedService: new CreatePetBreedService(petSpeciesRepo),
	})

	const routes = createPetRoutes({
		speciesRoutes: speciesRoutes,
		readRoutes: createPetReadRoutes(),
		writeRoutes: createPetWriteRoutes(),
		weightRoutes: createPetWeightRoutes(),
	})

	return { routes: routes }
}

export type { PetRoutes }
