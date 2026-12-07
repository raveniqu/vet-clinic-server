import { Elysia } from "elysia"

export function createPetSpeciesRoutes() {
	return new Elysia({ name: "pet-species-routes" })
}

export type PetSpeciesRoutes = ReturnType<typeof createPetSpeciesRoutes>
