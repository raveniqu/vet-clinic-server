#!/usr/bin/env bash
set -euo pipefail

LOG_FILE="/tmp/vet-clinic-e2e-local.log"
SERVER_PID=""

cleanup() {
	if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
		kill "$SERVER_PID" 2>/dev/null || true
		wait "$SERVER_PID" 2>/dev/null || true
	fi
}
trap cleanup EXIT INT TERM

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

if [ "$#" -gt 0 ]; then
	NODE_NO_WARNINGS=1 apidog run "$@" --project 1418745 -e 7013005 -r cli
else
	NODE_NO_WARNINGS=1 apidog run --test-suite 7725 --project 1418745 -e 7013005 -r cli
fi
