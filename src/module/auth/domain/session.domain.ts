import type { StaffRole } from "src/core/request-context"

export const SHORT_IDLE_TTL_SECONDS = 3600
export const SHORT_MAX_LIFETIME_MS = 24 * 60 * 60 * 1000
export const REMEMBER_IDLE_TTL_SECONDS = 7 * 24 * 60 * 60
export const REMEMBER_MAX_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000
export const REMEMBER_COOKIE_MAX_AGE_SECONDS = 2592000

export type SessionRecord = {
	readonly userId: number
	readonly role: StaffRole
	readonly rememberMe: boolean
	readonly createdAt: number
	readonly lastActiveAt: number
	readonly ipAddress: string
	readonly userAgent: string
}

export type CreateSessionInput = {
	readonly userId: number
	readonly role: StaffRole
	readonly rememberMe: boolean
	readonly ipAddress: string
	readonly userAgent: string
}

export type SessionRefreshOutcome = { readonly status: "expired" } | { readonly status: "active"; readonly session: Session; readonly ttlSeconds: number }

export class Session {
	readonly userId: number
	readonly role: StaffRole
	readonly rememberMe: boolean
	readonly createdAt: number
	readonly lastActiveAt: number
	readonly ipAddress: string
	readonly userAgent: string

	private constructor(record: SessionRecord) {
		this.userId = record.userId
		this.role = record.role
		this.rememberMe = record.rememberMe
		this.createdAt = record.createdAt
		this.lastActiveAt = record.lastActiveAt
		this.ipAddress = record.ipAddress
		this.userAgent = record.userAgent
	}

	static createNew(input: CreateSessionInput, nowMs: number): { readonly session: Session; readonly ttlSeconds: number } {
		const policy = Session.getPolicyWindow(input.rememberMe)
		const session = new Session({
			userId: input.userId,
			role: input.role,
			rememberMe: input.rememberMe,
			createdAt: nowMs,
			lastActiveAt: nowMs,
			ipAddress: input.ipAddress,
			userAgent: input.userAgent,
		})
		return {
			session: session,
			ttlSeconds: policy.idleTtlSeconds,
		}
	}

	static fromRecord(record: SessionRecord): Session {
		return new Session(record)
	}

	static cookieMaxAgeSeconds(rememberMe: boolean): number | null {
		return rememberMe ? REMEMBER_COOKIE_MAX_AGE_SECONDS : null
	}

	evaluateAndCalculateTtl(nowMs: number): SessionRefreshOutcome {
		const policy = Session.getPolicyWindow(this.rememberMe)
		const elapsedSinceCreate = nowMs - this.createdAt
		if (elapsedSinceCreate >= policy.absoluteMaxMs) {
			return { status: "expired" }
		}

		const elapsedSinceActive = nowMs - this.lastActiveAt
		if (elapsedSinceActive >= policy.idleTtlSeconds * 1000) {
			return { status: "expired" }
		}

		const remainingAbsoluteMs = policy.absoluteMaxMs - elapsedSinceCreate
		const remainingAbsoluteSeconds = Math.ceil(remainingAbsoluteMs / 1000)
		// Never pass 0 to node-cache because 0 means infinite TTL.
		const ttlSeconds = Math.max(1, Math.min(policy.idleTtlSeconds, remainingAbsoluteSeconds))

		return {
			status: "active",
			session: new Session({
				...this.toRecord(),
				lastActiveAt: nowMs,
			}),
			ttlSeconds: ttlSeconds,
		}
	}

	toRecord(): SessionRecord {
		return {
			userId: this.userId,
			role: this.role,
			rememberMe: this.rememberMe,
			createdAt: this.createdAt,
			lastActiveAt: this.lastActiveAt,
			ipAddress: this.ipAddress,
			userAgent: this.userAgent,
		}
	}

	private static getPolicyWindow(rememberMe: boolean): { readonly idleTtlSeconds: number; readonly absoluteMaxMs: number } {
		if (rememberMe) {
			return {
				idleTtlSeconds: REMEMBER_IDLE_TTL_SECONDS,
				absoluteMaxMs: REMEMBER_MAX_LIFETIME_MS,
			}
		}
		return {
			idleTtlSeconds: SHORT_IDLE_TTL_SECONDS,
			absoluteMaxMs: SHORT_MAX_LIFETIME_MS,
		}
	}
}
