import { Elysia } from "elysia"

export function createPetReadRoutes() {
	return new Elysia({ name: "pet-read-routes" })
}

export type PetReadRoutes = ReturnType<typeof createPetReadRoutes>
