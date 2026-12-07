import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import { CryptoRandomLettersGenerator } from "src/core/random-letters"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import type { PetWriteUnitOfWorkRepos } from "./domain/pet.repo"
import { PgPetRepository } from "./repository/pg-pet.repo"
import { type PetRoutes, createPetRoutes } from "./routes"
import { createPetReadRoutes } from "./routes/pet-read.routes"
import { createPetSpeciesRoutes } from "./routes/pet-species.routes"
import { createPetWeightRoutes } from "./routes/pet-weight.routes"
import { createPetWriteRoutes } from "./routes/pet-write.routes"
import { DeletePetService } from "./use-case/command/delete-pet/delete-pet.service"
import { RegisterPetService } from "./use-case/command/register-pet/register-pet.service"
import { UpdatePetStatusService } from "./use-case/command/update-pet-status/update-pet-status.service"
import { UpdatePetService } from "./use-case/command/update-pet/update-pet.service"

export type PetModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
	readonly clock: Clock
}

export function createPetModule(deps: PetModuleDeps) {
	const writeUow = new KyselyUnitOfWork<PetWriteUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		pets: new PgPetRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	const randomLetters = new CryptoRandomLettersGenerator()
	const registerPetService = new RegisterPetService(writeUow, deps.clock, randomLetters)
	const updatePetService = new UpdatePetService(writeUow, deps.clock)
	const updatePetStatusService = new UpdatePetStatusService(writeUow)
	const deletePetService = new DeletePetService(writeUow)

	const routes = createPetRoutes({
		speciesRoutes: createPetSpeciesRoutes(),
		readRoutes: createPetReadRoutes(),
		writeRoutes: createPetWriteRoutes({
			registerPetService: registerPetService,
			updatePetService: updatePetService,
			updatePetStatusService: updatePetStatusService,
			deletePetService: deletePetService,
		}),
		weightRoutes: createPetWeightRoutes(),
	})

	return { routes: routes }
}

export type { PetRoutes }
