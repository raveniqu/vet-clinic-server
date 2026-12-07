import type { Kysely } from "kysely"

import type { Clock } from "src/core/clock"
import { CryptoRandomLettersGenerator } from "src/core/random-letters"
import type { DB } from "src/shared/db/generated/db"
import { KyselyUnitOfWork } from "src/shared/db/kysely-uow"
import { PgRunningNumberSequenceRepository } from "src/shared/db/pg-running-number-sequence.repo"
import { AesGcmTaxIdCipher } from "./aes-gcm-tax-id-cipher"
import type { OwnerUnitOfWorkRepos } from "./domain/owner.repo"
import { PgOwnerReadRepository } from "./repository/pg-owner-read.repo"
import { PgOwnerRepository } from "./repository/pg-owner.repo"
import { type OwnerRoutes, createOwnerRoutes } from "./routes"
import { DeleteOwnerService } from "./use-case/command/delete-owner/delete-owner.service"
import { RegisterOwnerService } from "./use-case/command/register-owner/register-owner.service"
import { UpdateOwnerService } from "./use-case/command/update-owner/update-owner.service"
import { GetOwnerByIdService } from "./use-case/query/get-owner-by-id/get-owner-by-id.service"
import { ListOwnersService } from "./use-case/query/list-owners/list-owners.service"

export type OwnerModuleDeps = {
	readonly rwDb: Kysely<DB>
	readonly roDb: Kysely<DB>
	readonly clock: Clock
	readonly taxIdEncryptionKey: Uint8Array
	readonly taxIdHmacKey: Uint8Array
}

export function createOwnerModule(deps: OwnerModuleDeps) {
	const uow = new KyselyUnitOfWork<OwnerUnitOfWorkRepos>(deps.rwDb, (tx) => ({
		owners: new PgOwnerRepository(tx),
		sequences: new PgRunningNumberSequenceRepository(tx),
	}))
	const taxIdCipher = new AesGcmTaxIdCipher({
		encryptionKey: deps.taxIdEncryptionKey,
		hmacKey: deps.taxIdHmacKey,
	})
	const randomLetters = new CryptoRandomLettersGenerator()
	const registerOwnerService = new RegisterOwnerService(uow, deps.clock, taxIdCipher, randomLetters)
	const updateOwnerService = new UpdateOwnerService(uow, deps.clock, taxIdCipher)
	const deleteOwnerService = new DeleteOwnerService(uow)
	const ownerReadRepo = new PgOwnerReadRepository(deps.roDb)
	const getOwnerByIdService = new GetOwnerByIdService(ownerReadRepo, taxIdCipher)
	const listOwnersService = new ListOwnersService(ownerReadRepo, taxIdCipher)
	const routes = createOwnerRoutes({
		registerOwnerService: registerOwnerService,
		updateOwnerService: updateOwnerService,
		deleteOwnerService: deleteOwnerService,
		getOwnerByIdService: getOwnerByIdService,
		listOwnersService: listOwnersService,
	})

	return { routes: routes }
}

export type { Clock, OwnerRoutes }
