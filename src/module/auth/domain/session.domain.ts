import type { StaffRole } from "src/core/request-context"

export const SHORT_IDLE_TTL_SECONDS = 3600
export const SHORT_MAX_LIFETIME_MS = 24 * 60 * 60 * 1000
export const REMEMBER_IDLE_TTL_SECONDS = 7 * 24 * 60 * 60
export const REMEMBER_MAX_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000
export const REMEMBER_COOKIE_MAX_AGE_SECONDS = 2592000

export type SessionData = {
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

export type SessionRefreshOutcome = { readonly status: "expired" } | { readonly status: "active"; readonly session: SessionData; readonly ttlSeconds: number }

function getPolicyWindow(rememberMe: boolean): { readonly idleTtlSeconds: number; readonly absoluteMaxMs: number } {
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

export function createSessionRecord(input: CreateSessionInput, nowMs: number): { readonly session: SessionData; readonly ttlSeconds: number } {
	const policy = getPolicyWindow(input.rememberMe)
	return {
		session: {
			userId: input.userId,
			role: input.role,
			rememberMe: input.rememberMe,
			createdAt: nowMs,
			lastActiveAt: nowMs,
			ipAddress: input.ipAddress,
			userAgent: input.userAgent,
		},
		ttlSeconds: policy.idleTtlSeconds,
	}
}

export function evaluateAndRefreshSession(session: SessionData, nowMs: number): SessionRefreshOutcome {
	const policy = getPolicyWindow(session.rememberMe)
	const elapsedSinceCreate = nowMs - session.createdAt
	if (elapsedSinceCreate >= policy.absoluteMaxMs) {
		return { status: "expired" }
	}

	const elapsedSinceActive = nowMs - session.lastActiveAt
	if (elapsedSinceActive >= policy.idleTtlSeconds * 1000) {
		return { status: "expired" }
	}

	const remainingAbsoluteMs = policy.absoluteMaxMs - elapsedSinceCreate
	const remainingAbsoluteSeconds = Math.ceil(remainingAbsoluteMs / 1000)
	// Never pass 0 to node-cache because 0 means infinite TTL.
	const ttlSeconds = Math.max(1, Math.min(policy.idleTtlSeconds, remainingAbsoluteSeconds))

	return {
		status: "active",
		session: {
			...session,
			lastActiveAt: nowMs,
		},
		ttlSeconds: ttlSeconds,
	}
}

export function getSessionCookieMaxAge(rememberMe: boolean): number | null {
	return rememberMe ? REMEMBER_COOKIE_MAX_AGE_SECONDS : null
}
