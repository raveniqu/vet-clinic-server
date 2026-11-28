# syntax=docker/dockerfile:1

# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# Build stage
# Install production dependencies and compile the Elysia app into a standalone Bun binary
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# Debian (glibc) base: the compiled binary must match the glibc distroless runner.
# Pinned to the Bun minor matching the dev runtime ("bun --version"); bump consciously.
FROM oven/bun:1.4 AS build
WORKDIR /app

COPY package.json bun.lock ./
# --ignore-scripts skips dev-only lifecycle hooks (e.g. "prepare": "husky")
# since devDependencies and .git are omitted from the container build.
RUN bun install --frozen-lockfile --production --ignore-scripts

# tsconfig.json is needed at build time so Bun resolves path aliases (e.g. "src/*")
COPY tsconfig.json ./
COPY src ./src

ENV NODE_ENV=production
# Compile flags live in package.json "build" — single source of truth, shared with local builds.
RUN bun run build

# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# Runner stage
# Minimal glibc image running the standalone binary (no Bun runtime, no shell)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# base:nonroot runs as uid 65532. The binary is PID 1 and receives SIGTERM directly;
# the app registers SIGTERM/SIGINT handlers, so no init wrapper is needed.
# Pinned to the multi-arch index digest: distroless publishes no Debian-version tags,
# and the floating :nonroot tag can silently switch Debian releases between builds.
# Current digest = Debian 13 (trixie), matching the glibc of the build stage above.
# If the build stage's Debian jumps, re-pin this digest (glibc mismatch fails loudly
# at first run, not silently in production).
FROM gcr.io/distroless/base:nonroot@sha256:7088bf1cdc94a65af4e0d5ad94518ed489a372dec1ece38ff4411c6c15fb5864 AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# the build script writes the binary to the workdir root (see package.json "build")
COPY --from=build --chown=65532:65532 /app/server ./server

CMD ["./server"]
