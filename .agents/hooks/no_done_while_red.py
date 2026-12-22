import json
import subprocess
import sys

CHECKS = [
    ("bun run lint:boundaries", ["bun", "run", "lint:boundaries"]),
    ("bunx tsc --noEmit", ["bunx", "tsc", "--noEmit"]),
    ("bun run test", ["bun", "run", "test"]),
]


def allow_stop() -> None:
    print(json.dumps({"decision": "stop"}))
    sys.exit(0)


event = json.load(sys.stdin)

if (
    event.get("terminationReason") != "NO_TOOL_CALL"
    or not event.get("fullyIdle", True)
    or event.get("executionNum", 0) >= 3
):
    allow_stop()

root = event.get("cwd") or (event.get("workspacePaths") or ["."])[0]
status = subprocess.run(
    ["git", "status", "--porcelain"],
    cwd=root,
    capture_output=True,
    text=True,
).stdout.splitlines()

changed_files = [line[3:].strip() for line in status if len(line) > 3]
has_code_changes = any(not path.endswith(".md") for path in changed_files)
if not has_code_changes:
    allow_stop()

for label, cmd in CHECKS:
    result = subprocess.run(
        cmd,
        cwd=root,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        tail = (result.stdout + "\n" + result.stderr).strip()[-1500:]
        print(
            json.dumps(
                {
                    "decision": "continue",
                    "reason": (
                        f"Check failed ({label}). Fix the root cause. "
                        "Never loosen or delete assertions.\n\n" + tail
                    ),
                }
            )
        )
        sys.exit(0)

allow_stop()
