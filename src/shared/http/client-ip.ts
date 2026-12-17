export function extractClientIp(headers: Headers): string {
	const cfIp = headers.get("cf-connecting-ip")?.trim()
	if (cfIp !== undefined && cfIp.length > 0) {
		return cfIp
	}

	const forwardedFor = headers.get("x-forwarded-for")
	if (forwardedFor !== null) {
		const first = forwardedFor.split(",")[0]?.trim()
		if (first !== undefined && first.length > 0) {
			return first
		}
	}

	return "unknown"
}
