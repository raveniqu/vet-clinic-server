import type { StaffRole } from "src/core/request-context"

export type StaffUser = {
	readonly id: number
	readonly username: string
	readonly fullName: string
	readonly role: StaffRole
	readonly passwordHash: string
}

export function normalizeUsername(raw: string): string {
	return raw.trim().toLowerCase()
}
