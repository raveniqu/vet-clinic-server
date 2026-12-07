import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import type { DB } from "src/shared/db/generated/db"
import { type PetRoutes, createPetRoutes } from "./routes"
import { createPetReadRoutes } from "./routes/pet-read.routes"
import { createPetSpeciesRoutes } from "./routes/pet-species.routes"
import { createPetWeightRoutes } from "./routes/pet-weight.routes"
import { createPetWriteRoutes } from "./routes/pet-write.routes"

export type PetModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
	readonly clock: Clock
}

export function createPetModule(_deps: PetModuleDeps) {
	const routes = createPetRoutes({
		speciesRoutes: createPetSpeciesRoutes(),
		readRoutes: createPetReadRoutes(),
		writeRoutes: createPetWriteRoutes(),
		weightRoutes: createPetWeightRoutes(),
	})

	return { routes: routes }
}

export type { PetRoutes }
