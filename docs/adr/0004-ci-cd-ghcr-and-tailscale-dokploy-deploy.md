---
status: accepted
date: 2026-12-01
---

# Publish private GHCR images and deploy DEV via Tailscale OIDC into Dokploy

Three GitHub Actions workflows govern validation, DEV delivery, and production releases for `vet-clinic-server`, backed by a private GitHub Container Registry package (`ghcr.io/raveniqu/vet-clinic-server`):

- **CI (`.github/workflows/ci.yml`)** runs on pushes/merges to `main` and manual `workflow_dispatch` (no `pull_request` trigger). It pins Bun to `1.4.x` (matching `Dockerfile`'s `FROM oven/bun:1.4`) and executes the repo's fast done-gate: `bun run lint`, `bunx tsc --noEmit`, `bun run test` (which excludes Testcontainers integration tests), and `bun run build`.
- **CD (`.github/workflows/cd.yml`)** publishes DEV only after CI succeeds on `main`. It triggers on `workflow_run` (`CI`, `completed`) and gates both `build-and-push` and `deploy` on `workflow_run.conclusion == 'success' && workflow_run.head_branch == 'main'`. That branch guard is load-bearing even without PR triggers because a manual `workflow_dispatch` run on a feature branch also fires `workflow_run` in the default-branch context and would otherwise hijack `:latest`. `build-and-push` builds `Dockerfile` and pushes `ghcr.io/raveniqu/vet-clinic-server:latest` (with `flavor: latest=false` so `docker/metadata-action` never mints `latest` implicitly). `deploy` joins the VPS tailnet as an ephemeral `tag:ci` node using Tailscale Workload Identity Federation (`tailscale/github-action@v4`, job-scoped `permissions: id-token: write`, no static Tailscale secret), waits for peer propagation via `ping`, and calls Dokploy's `POST /api/application.deploy` using `curl --resolve <panel-host>:443:<vps-tailscale-ip>` with Traefik HTTP Basic Auth and `x-api-key`. `cleanup` runs SHA-pinned `dataaxiom/ghcr-cleanup-action` to delete untagged and stale versions while excluding semver tags (`^v?\d+\.\d+\.\d+$`).
- **Release (`.github/workflows/release.yml`)** triggers directly on `push: tags: ["v*"]` and publishes an immutable version-tagged image (`1.2.3`, `flavor: latest=false`) without triggering a deploy. Production advances via a manual image-tag bump and Deploy in Dokploy.

## Considered options

- **Trigger Dokploy through public IP bypass (`DOKPLOY_ORIGIN_IP` + `curl --resolve`), as used in earlier projects.** Rejected: bypassing Cloudflare Bot Fight Mode over the public internet required storing the VPS public origin IP as a secret and sending API calls across the public network. Because the VPS is already on Tailscale (ADR-0001), routing runner → VPS over Tailscale keeps the deploy trigger off the public edge while preserving Traefik hostname routing, TLS certificate verification, and HTTP Basic Auth.
- **Connect directly to the Dokploy panel container port over Tailscale (bypassing Traefik and Basic Auth).** Declined: assumes the panel port is published directly on the VPS host and bypasses TLS + Traefik middleware. Routing to `<vps-tailscale-ip>:443` via `--resolve` works regardless of container port publication and retains end-to-end TLS.
- **Authenticate `tailscale/github-action` with a static Tailscale OAuth client secret.** Rejected in favour of Workload Identity Federation (OIDC): OIDC eliminates a long-lived Tailscale secret to rotate and binds issuance directly to `repo:raveniqu@357283407/vet-clinic-server@1472303417:ref:refs/heads/main`.
- **Make the GHCR package public to avoid registry credentials in Dokploy.** Rejected: keeping the backend image private requires only a single read-only `read:packages` PAT in Dokploy and prevents exposing compiled server binaries publicly.
- **Merge release publishing into `cd.yml` or auto-deploy production on tag push.** Rejected: `workflow_run` sees `github.ref` as the default branch (breaking semver tag resolution), and automatic production deploys bypass deliberate cutover timing and database schema coordination.
- **Run CI on `pull_request` events or run Docker-backed integration tests in CI.** Declined: developers run the done-gate and Testcontainers integration suite locally before merging; limiting CI to `main` pushes avoids redundant runner minutes.

## Consequences

- **Manual one-time setup exists outside version control.** Tailscale ACLs (`tagOwners` for `tag:ci` and a rule scoped to `<vps-tailscale-ip>:443`), the Tailscale OIDC trust credential, Dokploy's GHCR pull credential, and GHCR package **Admin** access for `raveniqu/vet-clinic-server` (required because `GITHUB_TOKEN` DELETEs hit `/users/{owner}/packages/...` and silently 404 without package Admin) must be configured manually — documented step-by-step in `.github/workflows/README.md`.
- **Release quality is procedural, not machine-gated.** `release.yml` intentionally runs no CI checks; operators must tag only commits that already passed CI on `main`.
- **Dokploy deploy is fire-and-forget.** `cd.yml` succeeds when Dokploy accepts the deploy trigger (`2xx`), not when the new container passes health checks; rollout health is observed in Dokploy or via `GET /api/v1/health`.
- **Dokploy API key scope is instance-wide.** `DOKPLOY_API_KEY` can invoke any Dokploy API endpoint, not just this application; treat it as a high-value secret alongside the Traefik Basic Auth credentials.
