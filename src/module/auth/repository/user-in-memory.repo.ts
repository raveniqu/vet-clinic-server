import { type Result, ok } from "neverthrow"

import type { UnexpectedError } from "src/core/errors"
import type { RequestContext } from "src/core/request-context"
import type { PresetStaffUserConfig } from "src/shared/config/env"
import type { UserRepository } from "../domain/auth-ports"
import { type StaffUser, normalizeUsername } from "../domain/staff-user.domain"

export class UserInMemoryRepository implements UserRepository {
	private readonly byUsername = new Map<string, StaffUser>()
	private readonly byId = new Map<number, StaffUser>()

	constructor(users: readonly PresetStaffUserConfig[]) {
		for (const user of users) {
			const record: StaffUser = {
				id: user.id,
				username: normalizeUsername(user.username),
				fullName: user.fullName,
				role: user.role,
				passwordHash: user.passwordHash,
			}
			this.byUsername.set(record.username, record)
			this.byId.set(record.id, record)
		}
	}

	async findByUsername(_ctx: RequestContext, normalizedUsername: string): Promise<Result<StaffUser | null, UnexpectedError>> {
		return ok(this.byUsername.get(normalizedUsername) ?? null)
	}

	async findById(_ctx: RequestContext, userId: number): Promise<Result<StaffUser | null, UnexpectedError>> {
		return ok(this.byId.get(userId) ?? null)
	}
}
