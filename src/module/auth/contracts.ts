import { type Static, t } from "elysia"

import type { StaffRole } from "src/core/request-context"

export const LoginBodySchema = t.Object(
	{
		username: t.String({ minLength: 1, maxLength: 128 }),
		password: t.String({ minLength: 1, maxLength: 256 }),
		remember_me: t.Optional(t.Boolean()),
	},
	{ additionalProperties: false }
)

export type LoginBody = Static<typeof LoginBodySchema>

export type AuthMeResponse = {
	readonly user: {
		readonly id: number
		readonly username: string
		readonly full_name: string
		readonly role: StaffRole
	}
}
