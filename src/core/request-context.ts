export type StaffRole = "ADMIN" | "RECEPTIONIST"

export type AuthenticatedActor = {
	readonly userId: number
	readonly role: StaffRole
}

export type RequestContext = {
	readonly signal: AbortSignal
	readonly actor: AuthenticatedActor | null
}
