import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import { CryptoRandomLettersGenerator } from "src/core/random-letters"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import type { PetWriteUnitOfWorkRepos } from "./domain/pet.repo"
import { PgPetReadRepository } from "./repository/pg-pet-read.repo"
import { PgPetSpeciesReadRepository } from "./repository/pg-pet-species-read.repo"
import { PgPetSpeciesRepository } from "./repository/pg-pet-species.repo"
import { PgPetWeightReadRepository } from "./repository/pg-pet-weight-read.repo"
import { PgPetWeightRepository } from "./repository/pg-pet-weight.repo"
import { PgPetRepository } from "./repository/pg-pet.repo"
import { type PetRoutes, createPetRoutes } from "./routes"
import { createPetReadRoutes } from "./routes/pet-read.routes"
import { createPetSpeciesRoutes } from "./routes/pet-species.routes"
import { createPetWeightRoutes } from "./routes/pet-weight.routes"
import { createPetWriteRoutes } from "./routes/pet-write.routes"
import { CreatePetBreedService } from "./use-case/command/create-pet-breed/create-pet-breed.service"
import { CreatePetSpeciesService } from "./use-case/command/create-pet-species/create-pet-species.service"
import { DeletePetService } from "./use-case/command/delete-pet/delete-pet.service"
import { type RecordPetWeightRepos, RecordPetWeightService } from "./use-case/command/record-pet-weight/record-pet-weight.service"
import { RegisterPetService } from "./use-case/command/register-pet/register-pet.service"
import { UpdatePetStatusService } from "./use-case/command/update-pet-status/update-pet-status.service"
import { UpdatePetService } from "./use-case/command/update-pet/update-pet.service"
import { GetPetByIdService } from "./use-case/query/get-pet-by-id/get-pet-by-id.service"
import { GetPetStatisticsService } from "./use-case/query/get-pet-statistics/get-pet-statistics.service"
import { ListPetBreedsService } from "./use-case/query/list-pet-breeds/list-pet-breeds.service"
import { ListPetSpeciesService } from "./use-case/query/list-pet-species/list-pet-species.service"
import { ListPetWeightsService } from "./use-case/query/list-pet-weights/list-pet-weights.service"
import { ListPetsService } from "./use-case/query/list-pets/list-pets.service"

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

	const petReadRepo = new PgPetReadRepository(deps.roDb)
	const readRoutes = createPetReadRoutes({
		listPetsService: new ListPetsService(petReadRepo),
		getPetStatisticsService: new GetPetStatisticsService(petReadRepo),
		getPetByIdService: new GetPetByIdService(petReadRepo),
	})

	const writeUow = new KyselyUnitOfWork<PetWriteUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		pets: new PgPetRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	const randomLetters = new CryptoRandomLettersGenerator()
	const writeRoutes = createPetWriteRoutes({
		registerPetService: new RegisterPetService(writeUow, deps.clock, randomLetters),
		updatePetService: new UpdatePetService(writeUow, deps.clock),
		updatePetStatusService: new UpdatePetStatusService(writeUow),
		deletePetService: new DeletePetService(writeUow),
	})

	const weightUow = new KyselyUnitOfWork<RecordPetWeightRepos>(deps.rwDb, (tx) => ({
		petWeights: new PgPetWeightRepository(tx),
	}))
	const petWeightReadRepo = new PgPetWeightReadRepository(deps.roDb)
	const weightRoutes = createPetWeightRoutes({
		listPetWeightsService: new ListPetWeightsService(petWeightReadRepo),
		recordPetWeightService: new RecordPetWeightService(weightUow, deps.clock),
	})

	const routes = createPetRoutes({
		speciesRoutes: speciesRoutes,
		readRoutes: readRoutes,
		writeRoutes: writeRoutes,
		weightRoutes: weightRoutes,
	})

	return { routes: routes }
}

export type { PetRoutes }
