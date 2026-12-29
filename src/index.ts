import { getLogger } from "@logtape/logtape"

import { createApp } from "src/app"
import { createAuthModule } from "src/module/auth"
import { createClinicSettingsModule } from "src/module/clinic-settings"
import { createEmergencyRegistrationModule } from "src/module/emergency-registration"
import { createOwnerModule } from "src/module/owner"
import { createPetModule } from "src/module/pet"
import { loadConfig } from "src/shared/config/env"
import { createDbPools, waitForDbReady } from "src/shared/db/client"
import { setupLogging } from "src/shared/logger/logtape"

const conf = loadConfig(process.env)
await setupLogging(conf)

const logger = getLogger(["app", "bootstrap"])

const db = createDbPools({
	rwUrl: conf.DATABASE_RW_URL,
	roUrl: conf.DATABASE_RO_URL,
	rwMax: conf.DATABASE_RW_MAX_POOL,
	roMax: conf.DATABASE_RO_MAX_POOL,
	connectTimeoutSeconds: conf.DATABASE_CONNECT_TIMEOUT_SECONDS,
	rwStatementTimeoutMs: conf.DATABASE_RW_STATEMENT_TIMEOUT_MS,
	roStatementTimeoutMs: conf.DATABASE_RO_STATEMENT_TIMEOUT_MS,
	prepare: conf.DATABASE_PREPARE,
})

const dbReady = await waitForDbReady(db)
if (dbReady.isErr()) {
	logger.error("Database startup check failed: {reason}", { reason: dbReady.error.message })
	// postgres.js end() waits on in-flight connection retries, so cap it.
	await Promise.race([db.destroy(), Bun.sleep(2000)])
	process.exit(1)
}

const clock = { now: () => new Date() }

const cookieOptions = {
	secure: conf.NODE_ENV === "production",
	domain: conf.COOKIE_DOMAIN,
}

const authModule = createAuthModule({
	users: conf.AUTH_USERS,
	clock: clock,
	cookieOptions: cookieOptions,
})

const ownerModule = createOwnerModule({
	rwDb: db.rw,
	roDb: db.ro,
	clock: clock,
	taxIdEncryptionKey: conf.TAX_ID_ENCRYPTION_KEY,
	taxIdHmacKey: conf.TAX_ID_HMAC_KEY,
})

const petModule = createPetModule({
	rwDb: db.rw,
	roDb: db.ro,
	clock: clock,
})

const emergencyRegistrationModule = createEmergencyRegistrationModule({
	rwDb: db.rw,
	clock: clock,
})

const clinicSettingsModule = createClinicSettingsModule({
	rwDb: db.rw,
	roDb: db.ro,
	clock: clock,
})

const app = createApp({
	nodeEnv: conf.NODE_ENV,
	corsOrigins: conf.CORS_ORIGINS,
	authGuard: {
		nodeEnv: conf.NODE_ENV,
		authEnforce: conf.AUTH_ENFORCE,
		allowedOrigins: conf.CORS_ORIGINS,
		cookieOptions: cookieOptions,
		authenticateSession: authModule.authenticateSession,
	},
	authRoutes: authModule.routes,
	ownerRoutes: ownerModule.routes,
	petRoutes: petModule.routes,
	emergencyRegistrationRoutes: emergencyRegistrationModule.routes,
	clinicSettingsRoutes: clinicSettingsModule.routes,
}).listen({
	port: conf.PORT,
	maxRequestBodySize: 7 * 1024 * 1024, // 7 MB cap
})

logger.info("Server listening on port {port}", { port: conf.PORT, env: conf.NODE_ENV })

process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"))
process.on("SIGINT", () => void gracefulShutdown("SIGINT"))

let shuttingDown = false

async function gracefulShutdown(signal: string) {
	if (shuttingDown) {
		return
	}

	shuttingDown = true
	logger.info("Received {signal}, draining server and DB pools", { signal: signal })

	const timer = setTimeout(() => {
		logger.error("Forced exit after shutdown timeout")

		process.exit(1)
	}, 11_000)

	await app.stop()
	authModule.close()
	await db.destroy()
	clearTimeout(timer)

	logger.info("Graceful shutdown complete")
	process.exit(0)
}
