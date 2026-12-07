import { Elysia } from "elysia"

export function createPetWeightRoutes() {
	return new Elysia({ name: "pet-weight-routes" })
}

export type PetWeightRoutes = ReturnType<typeof createPetWeightRoutes>
