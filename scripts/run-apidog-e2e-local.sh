#!/usr/bin/env bash
set -euo pipefail

LOG_FILE="/tmp/vet-clinic-e2e-local.log"
APIDOG_LOG="/tmp/apidog-e2e.log"
SERVER_PID=""

cleanup() {
	if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
		kill "$SERVER_PID" 2>/dev/null || true
		wait "$SERVER_PID" 2>/dev/null || true
	fi
}
trap cleanup EXIT INT TERM

# Preflight DB DNS/TCP reachability before starting the local server (never echo credentials).
bun -e '
const raw = process.env.DATABASE_RW_URL
if (!raw) {
	process.stderr.write("Preflight failed: DATABASE_RW_URL is not set\n")
	process.exit(1)
}
let hostname: string
let port: number
try {
	const u = new URL(raw)
	hostname = u.hostname
	port = u.port ? Number(u.port) : 5432
	if (!hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error("bad host/port")
	}
} catch {
	process.stderr.write("Preflight failed: DATABASE_RW_URL is not a valid URL\n")
	process.exit(1)
}
const fail = () => {
	process.stderr.write(`Preflight failed: cannot reach DB host ${hostname}:${port} (check Tailscale/DB)\n`)
	process.exit(1)
}
const timer = setTimeout(fail, 1500)
try {
	const socket = await Bun.connect({
		hostname,
		port,
		socket: {
			open(s) {
				clearTimeout(timer)
				s.end()
				process.exit(0)
			},
			data() {},
			error() {
				clearTimeout(timer)
				fail()
			},
			connectError() {
				clearTimeout(timer)
				fail()
			},
		},
	})
	socket.flush()
} catch {
	clearTimeout(timer)
	fail()
}
'

PORT=3001 bun src/index.ts >"$LOG_FILE" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 30); do
	if [ "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3001/api/v1/health || true)" = "204" ]; then
		break
	fi
	if ! kill -0 "$SERVER_PID" 2>/dev/null; then
		echo "Local server exited unexpectedly. Last log lines:" >&2
		tail -n 20 "$LOG_FILE" >&2 || true
		exit 1
	fi
	sleep 1
done

if [ "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3001/api/v1/health || true)" != "204" ]; then
	echo "Timed out waiting for http://localhost:3001/api/v1/health. Last log lines:" >&2
	tail -n 20 "$LOG_FILE" >&2 || true
	exit 1
fi

set +e
if [ "$#" -gt 0 ]; then
	NODE_NO_WARNINGS=1 apidog run "$@" --project 1418745 -e 7013005 -r cli >"$APIDOG_LOG" 2>&1
	APIDOG_EXIT=$?
else
	NODE_NO_WARNINGS=1 apidog run --test-suite 7725 --project 1418745 -e 7013005 -r cli >"$APIDOG_LOG" 2>&1
	APIDOG_EXIT=$?
fi
set -e

APIDOG_LOG="$APIDOG_LOG" APIDOG_EXIT="$APIDOG_EXIT" SERVER_LOG="$LOG_FILE" bun -e '
const logPath = process.env.APIDOG_LOG ?? "/tmp/apidog-e2e.log"
const exitCode = Number(process.env.APIDOG_EXIT ?? "1")
const serverLog = process.env.SERVER_LOG ?? "/tmp/vet-clinic-e2e-local.log"
const raw = await Bun.file(logPath).text()
const clean = raw.replace(/\x1b\[[0-9;]*m/g, "")
const lines = clean.split(/\r?\n/)

const summaryLines: string[] = []
for (const line of lines) {
	if (/[┌├└│]/.test(line) || /\b(?:total|passed|failed|test-scenarios|assertions|executed|duration)\b/i.test(line)) {
		const trimmed = line.trimEnd()
		if (trimmed.length > 0) {
			summaryLines.push(trimmed)
		}
	}
}

const failureLines: string[] = []
const seen = new Set<string>()
const failRe = /(?:[✗✖×]|\bFAIL\b|\bAssertionError\b|\bError:|\bfailure\b)/i
for (let i = 0; i < lines.length && failureLines.length < 120; i++) {
	const line = lines[i] ?? ""
	if (!failRe.test(line)) {
		continue
	}
	const end = Math.min(lines.length, i + 5)
	for (let j = i; j < end && failureLines.length < 120; j++) {
		const trimmed = (lines[j] ?? "").trimEnd()
		if (trimmed.length > 0 && !seen.has(trimmed)) {
			seen.add(trimmed)
			failureLines.push(trimmed)
		}
	}
}

if (summaryLines.length > 0) {
	process.stdout.write("=== Apidog Summary ===\n")
	for (const line of summaryLines.slice(-60)) {
		process.stdout.write(`${line}\n`)
	}
}

if (failureLines.length > 0) {
	process.stdout.write("=== Failures ===\n")
	for (const line of failureLines) {
		process.stdout.write(`${line}\n`)
	}
}

if (exitCode === 0) {
	process.stdout.write(`PASS\nFull log: ${logPath}\n`)
} else {
	process.stdout.write(`FAIL (exit ${exitCode})\nFull log: ${logPath}\nServer log: ${serverLog}\n`)
}
'

exit "$APIDOG_EXIT"
