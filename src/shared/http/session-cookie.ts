export const SESSION_COOKIE_NAME = "session_id"

export type SessionCookieOptions = {
	readonly secure: boolean
	readonly domain: string | null
}

export type ParsedSessionCookie = {
	readonly exist: boolean
	readonly value: string
}

export function parseSessionCookie(cookieHeader: string | null): ParsedSessionCookie {
	if (cookieHeader === null || cookieHeader.length === 0) {
		return { exist: false, value: "" }
	}

	const pairs = cookieHeader.split(";")
	for (const pair of pairs) {
		const trimmed = pair.trim()
		const eqIndex = trimmed.indexOf("=")
		if (eqIndex <= 0) {
			continue
		}

		const name = trimmed.slice(0, eqIndex).trim()
		if (name !== SESSION_COOKIE_NAME) {
			continue
		}

		const value = trimmed.slice(eqIndex + 1).trim()
		if (value.length === 0) {
			return { exist: false, value: "" }
		}
		return { exist: true, value: value }
	}

	return { exist: false, value: "" }
}

export function buildCookieSessionId(rawToken: string, maxAgeSeconds: number | null, options: SessionCookieOptions): string {
	const parts = [`${SESSION_COOKIE_NAME}=${rawToken}`, "Path=/", "HttpOnly", "SameSite=Lax"]

	if (maxAgeSeconds !== null) {
		parts.push(`Max-Age=${maxAgeSeconds}`)
	}

	return appendCookieAttributes(parts, options)
}

export function buildClearCookieSessionId(options: SessionCookieOptions): string {
	return appendCookieAttributes([`${SESSION_COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"], options)
}

function appendCookieAttributes(parts: string[], options: SessionCookieOptions): string {
	if (options.secure) {
		parts.push("Secure")
	}
	if (options.domain !== null) {
		parts.push(`Domain=${options.domain}`)
	}
	return parts.join("; ")
}
