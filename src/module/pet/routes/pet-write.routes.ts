import { Elysia } from "elysia"

export function createPetWriteRoutes() {
	return new Elysia({ name: "pet-write-routes" })
}

export type PetWriteRoutes = ReturnType<typeof createPetWriteRoutes>
