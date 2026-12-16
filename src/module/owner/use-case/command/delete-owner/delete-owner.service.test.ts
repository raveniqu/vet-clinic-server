import { describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { type LogRecord, configure, reset } from "@logtape/logtape"
import { type Result, err, ok } from "neverthrow"

import { ConflictError, RequestAbortedError, UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { UnitOfWork } from "src/core/unit-of-work"
import type { OwnerRepository, OwnerUnitOfWorkRepos, RunningNumberSequenceRepository } from "src/module/owner/domain/owner.repo"
import { DeleteOwnerService } from "./delete-owner.service"

type FakeState = {
	uowRuns: number
	committed: number
	rolledBack: number
	deletedOwnerIds: number[]
	seenCtx: RequestContext[]
}

function createFakeDeps(softDeleteResult?: Result<boolean, ConflictError | UnexpectedError>) {
	const state: FakeState = {
		uowRuns: 0,
		committed: 0,
		rolledBack: 0,
		deletedOwnerIds: [],
		seenCtx: [],
	}

	const sequences: RunningNumberSequenceRepository = {
		async nextNumber() {
			return ok(1)
		},
	}

	const owners: OwnerRepository = {
		async create() {
			return ok(1)
		},
		async softDeleteActive(ctx: RequestContext, ownerId: number) {
			state.seenCtx.push(ctx)
			state.deletedOwnerIds.push(ownerId)
			return softDeleteResult ?? ok(true)
		},
		async findActiveForUpdate() {
			return ok(null)
		},
		async applyUpdate() {
			return ok(undefined)
		},
	}

	const uow: UnitOfWork<OwnerUnitOfWorkRepos> = {
		async run<T, E>(work: (repos: OwnerUnitOfWorkRepos) => Promise<Result<T, E>>) {
			state.uowRuns += 1
			const result = await work({ owners: owners, sequences: sequences })
			if (result.isErr()) {
				state.rolledBack += 1
			} else {
				state.committed += 1
			}
			return result
		},
	}

	return {
		service: new DeleteOwnerService(uow),
		state: state,
	}
}

async function withCapturedOwnerLogs(fn: (records: LogRecord[]) => Promise<void>) {
	const records: LogRecord[] = []
	await configure({
		reset: true,
		contextLocalStorage: new AsyncLocalStorage(),
		sinks: {
			test: (record: LogRecord) => {
				records.push(record)
			},
		},
		loggers: [{ category: ["app", "owner"], lowestLevel: "info", sinks: ["test"] }],
	})
	try {
		await fn(records)
	} finally {
		await reset()
	}
}

describe("DeleteOwnerService", () => {
	describe("execute", () => {
		describe("Happy cases", () => {
			test("soft-deletes active owner inside UoW, forwards ctx and ownerId, and logs only ownerId at info level", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const { service, state } = createFakeDeps(ok(true))
					const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

					const result = await service.execute(ctx, { ownerId: 42 })

					expect(result.isOk()).toBe(true)
					expect(state.uowRuns).toBe(1)
					expect(state.committed).toBe(1)
					expect(state.rolledBack).toBe(0)
					expect(state.deletedOwnerIds).toEqual([42])
					expect(state.seenCtx).toEqual([ctx])

					expect(records).toHaveLength(1)
					expect(records[0]?.level).toBe("info")
					expect(records[0]?.rawMessage).toBe("Owner {ownerId} soft-deleted")
					expect(records[0]?.properties).toEqual({ ownerId: 42 })
				})
			})

			test("commits idempotent no-op without emitting any log when owner is unknown or already soft-deleted", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const { service, state } = createFakeDeps(ok(false))
					const ctx: RequestContext = { signal: new AbortController().signal, actor: null }

					const result = await service.execute(ctx, { ownerId: 999 })

					expect(result.isOk()).toBe(true)
					expect(state.uowRuns).toBe(1)
					expect(state.committed).toBe(1)
					expect(state.rolledBack).toBe(0)
					expect(state.deletedOwnerIds).toEqual([999])
					expect(records).toHaveLength(0)
				})
			})
		})

		describe("Unhappy cases", () => {
			test("rolls back, propagates ConflictError, and emits no info log when owner has active pets", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const conflictErr = new ConflictError("Cannot delete owner with active pets.", "pets_owner_id_fkey")
					const { service, state } = createFakeDeps(err(conflictErr))

					const result = await service.execute({ signal: new AbortController().signal, actor: null }, { ownerId: 42 })

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBe(conflictErr)
					}
					expect(state.uowRuns).toBe(1)
					expect(state.committed).toBe(0)
					expect(state.rolledBack).toBe(1)
					expect(records).toHaveLength(0)
				})
			})
		})

		describe("Exception cases", () => {
			test("returns RequestAbortedError before opening UoW transaction when RequestContext.signal is aborted", async () => {
				const controller = new AbortController()
				controller.abort("client disconnected")
				const { service, state } = createFakeDeps(ok(true))

				const result = await service.execute({ signal: controller.signal, actor: null }, { ownerId: 42 })

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(RequestAbortedError)
				}
				expect(state.uowRuns).toBe(0)
			})

			test("rolls back, propagates UnexpectedError, and emits no info log when repository fails", async () => {
				await withCapturedOwnerLogs(async (records) => {
					const dbErr = new UnexpectedError("db connection lost", new Error("ECONNRESET"))
					const { service, state } = createFakeDeps(err(dbErr))

					const result = await service.execute({ signal: new AbortController().signal, actor: null }, { ownerId: 42 })

					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBe(dbErr)
					}
					expect(state.uowRuns).toBe(1)
					expect(state.rolledBack).toBe(1)
					expect(records).toHaveLength(0)
				})
			})
		})
	})
})
