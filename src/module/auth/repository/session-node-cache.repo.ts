import NodeCache from "@cacheable/node-cache"
import { Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { SessionRepository } from "../domain/auth-ports"
import { Session, type SessionRecord } from "../domain/session.domain"

export type SessionNodeCacheRepositoryOptions = {
	readonly maxKeys: number
}

export class SessionNodeCacheRepository implements SessionRepository {
	private readonly cache: NodeCache<SessionRecord>

	constructor(options: SessionNodeCacheRepositoryOptions) {
		this.cache = new NodeCache<SessionRecord>({
			stdTTL: 3600,
			checkperiod: 120,
			deleteOnExpire: true,
			maxKeys: options.maxKeys,
			useClones: true,
		})
	}

	async set(_ctx: RequestContext, tokenHash: string, session: Session, ttlSeconds: number): Promise<Result<void, UnexpectedError>> {
		const res = this.writeEntry(tokenHash, session, ttlSeconds, false)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(undefined)
	}

	async get(_ctx: RequestContext, tokenHash: string): Promise<Result<Session | null, UnexpectedError>> {
		const res = Result.fromThrowable(() => this.cache.get(tokenHash), mapCacheError)()
		if (res.isErr()) {
			return err(res.error)
		}
		if (res.value === undefined) {
			return ok(null)
		}
		return ok(Session.fromRecord(res.value))
	}

	async refreshIfExists(_ctx: RequestContext, tokenHash: string, session: Session, ttlSeconds: number): Promise<Result<boolean, UnexpectedError>> {
		return this.writeEntry(tokenHash, session, ttlSeconds, true)
	}

	async delete(_ctx: RequestContext, tokenHash: string): Promise<Result<void, UnexpectedError>> {
		const res = Result.fromThrowable(() => {
			this.cache.del(tokenHash)
		}, mapCacheError)()
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(undefined)
	}

	close(): void {
		this.cache.close()
	}

	private writeEntry(tokenHash: string, session: Session, ttlSeconds: number, requireExisting: boolean): Result<boolean, UnexpectedError> {
		const res = Result.fromThrowable(() => {
			if (requireExisting && !this.cache.has(tokenHash)) {
				return false
			}
			this.cache.set(tokenHash, session.toRecord(), ttlSeconds)
			return true
		}, mapCacheError)()
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(res.value)
	}
}

function mapCacheError(error: unknown): UnexpectedError {
	const message = error instanceof Error ? error.message : String(error)
	return new UnexpectedError(`Session repository error: ${message}`, error)
}
