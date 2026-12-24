import { Elysia } from "elysia"

import type { PetReadRoutes } from "./routes/pet-read.routes"
import type { PetSpeciesRoutes } from "./routes/pet-species.routes"
import type { PetWeightRoutes } from "./routes/pet-weight.routes"
import type { PetWriteRoutes } from "./routes/pet-write.routes"

export type PetRoutesDeps = {
	readonly speciesRoutes: PetSpeciesRoutes
	readonly writeRoutes: PetWriteRoutes
	readonly readRoutes: PetReadRoutes
	readonly weightRoutes: PetWeightRoutes
}

export function createPetRoutes(deps: PetRoutesDeps) {
	return new Elysia({ name: "pet-routes", normalize: false }).use(deps.speciesRoutes).use(deps.readRoutes).use(deps.writeRoutes).use(deps.weightRoutes)
}

export type PetRoutes = ReturnType<typeof createPetRoutes>
