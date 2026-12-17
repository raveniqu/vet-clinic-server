import NodeCache from "@cacheable/node-cache"
import { Result, err, ok } from "neverthrow"

import { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { SessionStore } from "../domain/auth-ports"
import type { SessionData } from "../domain/session.domain"

export type NodeCacheSessionStoreOptions = {
	readonly maxKeys: number
}

function mapCacheError(error: unknown): UnexpectedError {
	const message = error instanceof Error ? error.message : String(error)
	return new UnexpectedError(`Session store error: ${message}`, error)
}

export class NodeCacheSessionStore implements SessionStore {
	private readonly cache: NodeCache<SessionData>

	constructor(options: NodeCacheSessionStoreOptions) {
		this.cache = new NodeCache<SessionData>({
			stdTTL: 3600,
			checkperiod: 120,
			deleteOnExpire: true,
			maxKeys: options.maxKeys,
			useClones: true,
		})
	}

	private writeEntry(tokenHash: string, session: SessionData, ttlSeconds: number, requireExisting: boolean): Result<boolean, UnexpectedError> {
		const res = Result.fromThrowable(() => {
			if (requireExisting && !this.cache.has(tokenHash)) {
				return false
			}
			this.cache.set(tokenHash, session, ttlSeconds)
			return true
		}, mapCacheError)()
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(res.value)
	}

	async set(_ctx: RequestContext, tokenHash: string, session: SessionData, ttlSeconds: number): Promise<Result<void, UnexpectedError>> {
		const res = this.writeEntry(tokenHash, session, ttlSeconds, false)
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(undefined)
	}

	async get(_ctx: RequestContext, tokenHash: string): Promise<Result<SessionData | null, UnexpectedError>> {
		const res = Result.fromThrowable(() => this.cache.get(tokenHash), mapCacheError)()
		if (res.isErr()) {
			return err(res.error)
		}
		return ok(res.value ?? null)
	}

	async touch(_ctx: RequestContext, tokenHash: string, session: SessionData, ttlSeconds: number): Promise<Result<boolean, UnexpectedError>> {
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
}
