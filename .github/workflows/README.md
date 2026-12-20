# CI/CD Setup Handbook (`vet-clinic-server`)

End-to-end guide covering why each workflow step exists and how to configure and verify every prerequisite **before** and **through** GitHub Actions activation.

Architectural rationale lives in [`docs/adr/0004-ci-cd-ghcr-and-tailscale-dokploy-deploy.md`](../../docs/adr/0004-ci-cd-ghcr-and-tailscale-dokploy-deploy.md) and [`docs/adr/0005-dokploy-panel-via-tailscale-serve.md`](../../docs/adr/0005-dokploy-panel-via-tailscale-serve.md).

---

## Pipeline Overview

```text
Push / Merge to main (or manual workflow_dispatch)
  └─► CI (ci.yml)
        lint (Biome) ──► tsc --noEmit ──► bun run test ──► bun run build
          │ (only when conclusion == success AND head_branch == main)
          ▼
      CD (cd.yml)
        ├─► build-and-push ──► ghcr.io/raveniqu/vet-clinic-server:latest (private)
        ├─► deploy ──► Tailscale OIDC (ephemeral tag:ci node)
        │                ──► tailscale serve https://<vps>.tailffb0c3.ts.net
        │                ──► Dokploy POST /api/application.deploy (x-api-key)
        │                ──► DEV app pulls :latest
        └─► cleanup ──► prune untagged & stale GHCR versions (keeps semver tags)

Push git tag vX.Y.Z
  └─► Release (release.yml)
        └─► build-and-push ──► ghcr.io/raveniqu/vet-clinic-server:X.Y.Z (no :latest)
              └─► Manual tag bump + Deploy in production Dokploy app
```

---

## Workflows

### `ci.yml` — Fast Verification Gate on `main`

```text
[Trigger: push -> main | workflow_dispatch]
     │  permissions: contents: read
     │  concurrency: ci-<workflow>-<ref> (cancel-in-progress: true)
     ▼
┌──────────────────────────────────────────────────────────┐
│ Job: lint-test-build  (ubuntu-latest)                    │
│                                                          │
│  1. Checkout             (actions/checkout@v7)           │
│  2. Install Bun 1.4.x    (matches Dockerfile)            │
│  3. bun install          (--frozen-lockfile)             │
│  4. bun run lint         (Biome format + lint)           │
│  5. bunx tsc --noEmit    (strict TS typecheck)           │
│  6. bun run test         (unit + route; skips Docker)    │
│  7. bun run build        (standalone binary compile)     │
└───────────────────────────┬──────────────────────────────┘
                            │
              ┌─────────────┴─────────────┐
              ▼                           ▼
          [FAILED]                    [SUCCESS]
         stop here              fires workflow_run("CI")
                                     ──► cd.yml
```

### `cd.yml` — DEV Image Publishing, Deploy Trigger, and Registry Cleanup

```text
[Trigger: workflow_run("CI", completed)]
     │  concurrency: cd-<head_sha> (cancel-in-progress: true)
     ▼
┌──────────────────────────────────────────────────────────┐
│ Gate: conclusion == 'success' AND head_branch == 'main'  │
└──────┬───────────────────────────────────────────┬───────┘
       │ false (failed CI / non-main dispatch)     │ true
       ▼                                           ▼
   [SKIPPED]    ┌────────────────────────────────────────────────────┐
                │ Job 1: build-and-push (contents:read, packages:wr) │
                │  1. Checkout verified commit (ref: head_sha)       │
                │  2. Login ghcr.io (GITHUB_TOKEN)                   │
                │  3. Metadata: latest=false + explicit :latest      │
                │  4. Build & push ─► ghcr.io/.../server:latest      │
                └─────────────────────────┬──────────────────────────┘
                                          │
              ┌───────────────────────────┴───────────────────────┐
              ▼ (parallel)                                        ▼ (parallel)
┌────────────────────────────────────────┐  ┌─────────────────────────────────┐
│ Job 2: deploy                          │  │ Job 3: cleanup                  │
│  perms: id-token: write                │  │  perms: packages: write         │
│  queue: dokploy-dev-deploy (no cancel) │  │                                 │
│                                        │  │  ghcr-cleanup-action v1.3.0     │
│  1. Validate 4 secrets + 2 vars        │  │  - delete untagged manifests    │
│  2. Tailscale OIDC ─► ephemeral tag:ci │  │  - keep-n-tagged: 3             │
│     + ping <VPS_TS_IP>                 │  │  - exclude ^v?\d+\.\d+\.\d+$    │
│  3. curl --resolve <ts.net>:443:TS_IP  │  │    (keeps prod release tags)    │
│     -H x-api-key (Dokploy API)         │  └─────────────────────────────────┘
│     POST /api/application.deploy       │
└───────────────────┬────────────────────┘
                    ▼
  VPS tailscale serve ─► <vps>.ts.net ─► Dokploy ─► pulls :latest ─► DEV
```

### `release.yml` — Production Immutable Image Publisher

```text
[Trigger: push git tag v*]  (e.g. git tag v1.2.3 && git push origin v1.2.3)
     │  permissions: contents: read, packages: write
     │  concurrency: release-<ref> (cancel-in-progress: true)
     │  note: no CI gate (procedural: tag only CI-green main commits)
     ▼
┌──────────────────────────────────────────────────────────┐
│ Job: build-and-push  (ubuntu-latest)                     │
│                                                          │
│  1. Checkout tagged commit                               │
│  2. Login ghcr.io            (GITHUB_TOKEN)              │
│  3. Metadata: latest=false   (DEV :latest untouched!)    │
│     type=semver -> tag 1.2.3                             │
│  4. Build & push ─► ghcr.io/.../server:1.2.3             │
└───────────────────────────┬──────────────────────────────┘
                            │ (no auto-deploy)
                            ▼
          Operator updates tag to 1.2.3 in Dokploy
                 and clicks Deploy (PROD)
```

---

## Prerequisites

- Admin access to your **Tailscale** tailnet (`Owner`, `Admin`, or `Network admin`)
- Admin access to the **Dokploy** panel and existing VPS (already connected to Tailscale, hosting `vet-clinic-postgresdev` per [ADR-0001](../../docs/adr/0001-dev-database-as-dedicated-compose.md))
- Admin access to the GitHub repository **`raveniqu/vet-clinic-server`**
- Your local machine connected to the same Tailscale tailnet (for Step 2 preflight)

---

## Step 1 — Configure Tailscale ACLs & OIDC Federated Identity

The `deploy` job joins your tailnet as an ephemeral, pre-approved `tag:ci` node using GitHub OIDC — no static Tailscale secret is stored in GitHub.

### 1.1 Find the VPS's Tailscale IPv4 address

From any machine on your tailnet (or in the Tailscale Admin Console → **Machines**):

```bash
tailscale status
```

Note the VPS's `100.x.y.z` IPv4 address. You will store this as `DOKPLOY_VPS_TAILSCALE_IP`.

### 1.2 Define `tag:ci` and restrict its access in Tailscale ACLs

Open **Tailscale Admin Console → Access controls** (`https://login.tailscale.com/admin/acls/file`) and ensure `tag:ci` has an owner and can reach **only** the VPS on TCP port `443`:

```jsonc
{
    "tagOwners": {
        "tag:ci": ["autogroup:admin"]
    },
    "acls": [
        {
            "action": "accept",
            "src": ["tag:ci"],
            "dst": ["<VPS_TAILSCALE_IP>:443"]
        }
    ]
}
```

> Replace `<VPS_TAILSCALE_IP>` with the `100.x.y.z` address from Step 1.1 (or a Tailscale host alias / `tag:vps` if you tag your VPS). Click **Save**.

### 1.3 Create the OpenID Connect Trust Credential

1. Open **Tailscale Admin Console → Settings → Trust credentials** (`https://console.tailscale.com/admin/settings/trust-credentials`).
2. Click **Credential** → select **OpenID Connect**.
3. Configure the credential:
   - **Issuer:** Select **GitHub Actions**
   - **Subject:** `repo:raveniqu@357283407/vet-clinic-server@1472303417:ref:refs/heads/main`
     *(GitHub repos created after July 15, 2026 emit immutable OIDC subject claims `repo:<owner>@<owner_id>/<repo>@<repo_id>:ref:refs/heads/<branch>` by default, not `repo:<owner>/<repo>:...`.)*
   - **Custom claims (optional, stricter):** `job_workflow_ref` = `raveniqu/vet-clinic-server/.github/workflows/cd.yml@refs/heads/main`
   - **Scopes:** Check **Auth Keys → Write** (`auth_keys`)
   - **Tags:** Select `tag:ci`
4. Click **Generate credential**.
5. Copy both generated values (you can view them again later in Trust credentials):
   - **Client ID** → will become GitHub secret `TAILSCALE_OAUTH_CLIENT_ID`
   - **Audience** (format: `api.tailscale.com/<client-id>`) → will become GitHub secret `TAILSCALE_AUDIENCE`

### Verify Step 1

1. **VPS reachable over Tailscale:**

   ```bash
   tailscale ping <VPS_TAILSCALE_IP>
   ```

   **Pass:** prints `pong from <vps-name> (<VPS_TAILSCALE_IP>) ...`.
2. **ACL scoping:** In **Tailscale Admin → Access controls → Preview rules**, select `tag:ci` as the source:
   - **Pass:** `<VPS_TAILSCALE_IP>:443` is **allowed**, and unrelated ports on the VPS (e.g. `22`, `5433`) and other devices are **not allowed** (if they are allowed, a broad `src: ["*"]` rule is still overriding it).
3. **OIDC credential:** In **Settings → Trust credentials** (filter `Client type: OIDC`), confirm the entry lists **Scopes:** `auth_keys (write)`, **Tags:** `tag:ci`, and **Subject:** `repo:raveniqu@357283407/vet-clinic-server@1472303417:ref:refs/heads/main`.

---

## Step 2 — Publish the Panel on the Tailnet (`tailscale serve`) and Preflight

The Dokploy panel is reachable **only on the tailnet**, at `https://<my_vps>.tailffb0c3.ts.net`, published by `tailscale serve` on the VPS ([ADR-0005](../../docs/adr/0005-dokploy-panel-via-tailscale-serve.md)). No public domain, no Cloudflare edge, no Traefik — tailnet membership gates access, and the Dokploy `x-api-key` still gates the API.

### 2.1 Verify the panel's local binding (on the VPS, over SSH)

```bash
ss -tlnp | grep ':3000'
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:3000
```

**Pass:** the panel answers locally with `200`/`30x`. ⚠️ If `ss` shows `0.0.0.0:3000` or `*:3000`, the plain-HTTP panel is already exposed on the VPS public IP — rebind it to loopback or firewall the port (e.g. `ufw deny 3000/tcp`); Cloudflare only fronts `:443`.

### 2.2 Enable HTTPS certificates for the tailnet (once)

In **Tailscale Admin → DNS → HTTPS Certificates**, enable certificate provisioning if not already on. `tailscale serve` needs this to provision the Let's Encrypt certificate for the `*.ts.net` name.

### 2.3 Enable serve (on the VPS)

```bash
sudo tailscale serve --bg http://localhost:3000
tailscale serve status
```

This publishes the panel at `https://<my_vps>.tailffb0c3.ts.net`; the certificate is provisioned and renewed automatically by Tailscale.

### Verify Step 2

From your Tailscale-connected Mac:

```bash
curl -i https://<my_vps>.tailffb0c3.ts.net/api/trpc
```

- **Pass:**
  - TLS handshake succeeds **without** `-k` / `--insecure` (Tailscale-issued Let's Encrypt certificate for the `ts.net` name).
  - Response is `HTTP/2 401` with `content-type: application/json`, body `{"message":"Unauthorized"}` — Dokploy's own auth (no `x-api-key` was sent), proving serve, TLS, and the tailnet path all work. There is **no** Basic Auth on this path (ADR-0005).
- **Fail signals:**
  - Connection refused / timeout → `tailscale serve` is off (`tailscale serve status` on the VPS), or your machine is not on the tailnet.
  - TLS certificate error → HTTPS Certificates not enabled (Step 2.2) or the certificate is still provisioning; re-check `tailscale serve status` after a minute.

---

## Step 3 — Add Private GHCR Pull Credentials in Dokploy

Because `ghcr.io/raveniqu/vet-clinic-server` is a **private** package, Dokploy needs a read-only GitHub token to pull images.

### 3.1 Create a read-only Classic PAT

1. Open **GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)**.
2. Click **Generate new token (classic)**.
3. Name it clearly (e.g. `dokploy-ghcr-pull-vet-clinic`), set an expiration, and check **only** `read:packages`.
4. Copy the token immediately.

### 3.2 Register GHCR in Dokploy

1. Open **Dokploy → Settings → Registry** → **Add Registry**.
2. Fill in:
   - **Registry Name:** `GHCR (raveniqu)` (or reuse your existing `raveniqu` GHCR registry if already configured)
   - **Username:** `raveniqu`
   - **Password:** `<read:packages PAT from Step 3.1>`
   - **Registry URL:** `ghcr.io`
   - **Image Prefix:** `raveniqu` (optional; match your existing Dokploy convention)
3. Click **Test Registry** → **Create**.

### Verify Step 3

1. In Dokploy → **Settings → Registry**, clicking **Test Registry** on the GHCR entry succeeds with no authentication error.
2. (Optional local check) Verify the PAT directly with Docker:

   ```bash
   echo "<PAT>" | docker login ghcr.io -u raveniqu --password-stdin && docker logout ghcr.io
   ```

   **Pass:** prints `Login Succeeded`.

---

## Step 4 — Create the DEV Dokploy Application (`vet-clinic-server`)

### 4.1 Create the application

1. In Dokploy, open (or create) the **vet-clinic** project → **Create Service → Application**.
2. Name it (e.g. `vet-clinic-server-dev`).
3. Under **General → Provider**, select **Docker**:
   - **Docker Image:** `ghcr.io/raveniqu/vet-clinic-server:latest`
   - **Registry:** Select the GHCR registry from Step 3.2.
   - Leave Dokploy's built-in auto-deploy off (CD triggers deploys explicitly via the Dokploy API).
4. Save.

### 4.2 Attach the HTTPS domain

1. Open the app's **Domains** tab → **Add Domain**.
2. Set your DEV API hostname (e.g. `dev-api.vetclinic.example.com`), **Container Port:** `3000` (matches `EXPOSE 3000` in [`Dockerfile`](../../Dockerfile)), enable **HTTPS** (Let's Encrypt / your existing Traefik cert resolver).
3. Ensure DNS points the DEV API hostname to the VPS (or Cloudflare proxy, matching your other apps).

### 4.3 Configure runtime environment variables

Open the app's **Environment** tab and set the variables validated at boot by [`src/shared/config/env.ts`](../../src/shared/config/env.ts) (see also [`.env.example`](../../.env.example)):

```dotenv
NODE_ENV=production
PORT=3000
LOG_LEVEL=info
CORS_ORIGINS=https://<your-dev-frontend-origin>

# Connect to vet-clinic-postgresdev (ADR-0001):
#   - Option A (preferred if vet-clinic-postgresdev is on dokploy-network):
#       postgres://vet_serverapp_rw:<PASSWORD>@<postgres-compose-service>:5432/vet_clinic_dev?sslmode=prefer
#   - Option B (via the VPS Tailscale binding on port 5433):
#       postgres://vet_serverapp_rw:<PASSWORD>@<VPS_TAILSCALE_IP>:5433/vet_clinic_dev?sslmode=prefer
DATABASE_RW_URL=postgres://vet_serverapp_rw:<RW_PASSWORD>@<HOST>:<PORT>/vet_clinic_dev?sslmode=prefer
DATABASE_RO_URL=postgres://vet_serverapp_ro:<RO_PASSWORD>@<HOST>:<PORT>/vet_clinic_dev?sslmode=prefer
DATABASE_RW_MAX_POOL=1
DATABASE_RO_MAX_POOL=1
DATABASE_CONNECT_TIMEOUT_SECONDS=10
DATABASE_RW_STATEMENT_TIMEOUT_MS=10000
DATABASE_RO_STATEMENT_TIMEOUT_MS=5000
DATABASE_PREPARE=true

# Generate two distinct 32-byte hex keys locally: openssl rand -hex 32
# TAX_ID_ENCRYPTION_KEY: exact 64 hex chars (32 bytes, AES-256-GCM)
# TAX_ID_HMAC_KEY: >= 64 hex chars (>= 32 bytes, HMAC-SHA256 blind index)
TAX_ID_ENCRYPTION_KEY=<64-hex-chars>
TAX_ID_HMAC_KEY=<64-hex-chars>

# Session Authentication (ADR-0008):
# Generate Argon2id hash:
#   bun -e 'console.log(Bun.password.hashSync("YOUR_PASSWORD", { algorithm: "argon2id" }))'
# Encode JSON array:
#   bun -e 'console.log(Buffer.from(JSON.stringify([{id:1,username:"admin",full_name:"Clinic Admin",role:"ADMIN",password_hash:"$argon2id$..."}])).toString("base64"))'
# Note: COOKIE_DOMAIN is required when NODE_ENV=production (.ts.net is on the Public Suffix List, so use full hostname/tailnet domain).
AUTH_ENFORCE=false
COOKIE_DOMAIN=<your-cookie-domain>
AUTH_USERS_BASE64=<base64-json-staff-users>
```

Operational notes from the codebase:

- **Startup DB check:** [`src/index.ts`](../../src/index.ts) runs `waitForDbReady(db)` before listening (retries up to 30s and asserts `db.ro` reports `default_transaction_read_only = on`). A misconfigured DB URL or network exits with code `1` loudly in container logs.
- **Health endpoint:** [`src/shared/http/health-plugin.ts`](../../src/shared/http/health-plugin.ts) serves `GET /api/v1/health` → `204 No Content`. (The image is distroless with no `curl`/`sh`, so configure HTTP health checks at the proxy/external layer rather than inside the container.)
- **Graceful shutdown:** [`src/index.ts`](../../src/index.ts) drains connections on `SIGTERM` with an `11s` forced-exit timer. If you configure a stop grace period in Dokploy's Swarm/Advanced settings, set `stop_grace_period` ≥ `15s` so Docker does not send `SIGKILL` at the 10s default.

### 4.4 Collect Dokploy values for GitHub Actions

1. **Application ID (`DOKPLOY_APP_ID`):** Open the new app in Dokploy and copy its ID from the URL (`.../services/application/<DOKPLOY_APP_ID>`) or the **Advanced / Deployments** view.
2. **Panel URL (`DOKPLOY_URL`):** `https://<my_vps>.tailffb0c3.ts.net` — the `tailscale serve` URL from Step 2, no trailing slash.
3. **API Key (`DOKPLOY_API_KEY`):** Reuse your existing key or create one in **Dokploy → Settings → Profile → API/CLI Keys**. Remember this key is instance-wide; treat it as high-value.

### Verify Step 4

1. **Provider & Registry:** Dokploy app → **General** shows Docker image `ghcr.io/raveniqu/vet-clinic-server:latest`, GHCR registry selected, Auto Deploy off.
2. **Domain DNS:**

   ```bash
   dig +short <your-dev-api-domain>
   ```

   **Pass:** returns your VPS IP or Cloudflare proxy IPs (not empty / `NXDOMAIN`).
3. **Environment completeness:** Confirm in Dokploy's **Environment** tab that `DATABASE_RW_URL`, `DATABASE_RO_URL`, `TAX_ID_ENCRYPTION_KEY` (64 hex chars), `TAX_ID_HMAC_KEY` (≥ 64 hex chars), `CORS_ORIGINS`, `AUTH_ENFORCE`, `COOKIE_DOMAIN`, `AUTH_USERS_BASE64`, `PORT=3000`, and `NODE_ENV=production` are all saved (no blank values or unreplaced `<...>` placeholders).
4. **API key listed:** Dokploy → **Settings → Profile → API/CLI Keys** shows the key you plan to use as active. (Do not click **Deploy** yet — the GHCR image does not exist until Step 6.)

---

## Step 5 — Configure GitHub Repository Secrets & Variables

Open **GitHub → `raveniqu/vet-clinic-server` → Settings → Secrets and variables → Actions**.

### Repository Secrets (`Secrets` tab)

| Name                        | Value                                                           | Used by             |
|-----------------------------|-----------------------------------------------------------------|---------------------|
| `TAILSCALE_OAUTH_CLIENT_ID` | Tailscale OIDC Client ID from Step 1.3                          | `cd.yml` (`deploy`) |
| `TAILSCALE_AUDIENCE`        | Tailscale OIDC Audience (`api.tailscale.com/...`) from Step 1.3 | `cd.yml` (`deploy`) |
| `DOKPLOY_VPS_TAILSCALE_IP`  | VPS Tailscale IPv4 (`100.x.y.z`) from Step 1.1                  | `cd.yml` (`deploy`) |
| `DOKPLOY_API_KEY`           | Dokploy instance API key from Step 4.4                          | `cd.yml` (`deploy`) |

> After the `ts.net` path is green, delete the retired `DOKPLOY_BASIC_AUTH_USERNAME` / `DOKPLOY_BASIC_AUTH_PASSWORD` secrets (ADR-0005).

### Repository Variables (`Variables` tab)

| Name             | Value                                                    | Used by             |
|------------------|----------------------------------------------------------|---------------------|
| `DOKPLOY_URL`    | `https://<my_vps>.tailffb0c3.ts.net` (from Step 2)        | `cd.yml` (`deploy`) |
| `DOKPLOY_APP_ID` | DEV Dokploy Application ID from Step 4.4                 | `cd.yml` (`deploy`) |

> Neither `ci.yml` nor `release.yml` requires any custom secrets or variables — `release.yml` uses the built-in `GITHUB_TOKEN`.

### Verify Step 5

Run from your local repo directory with `gh` CLI (or check the GitHub UI):

```bash
gh secret list
gh variable list
```

- **Pass:** `gh secret list` shows all **4** secret names (`TAILSCALE_OAUTH_CLIENT_ID`, `TAILSCALE_AUDIENCE`, `DOKPLOY_VPS_TAILSCALE_IP`, `DOKPLOY_API_KEY`), and `gh variable list` shows `DOKPLOY_URL` (the `ts.net` URL from Step 2, starts with `https://`, no trailing `/`) and `DOKPLOY_APP_ID` (exact match to Step 4.4).

---

## Step 6 — First Push, GHCR Package Admin Post-Step, and Smoke Test

### 6.1 Merge the workflows into `main`

Once your branch containing `.github/workflows/{ci,cd,release}.yml` is merged into `main`:

1. **CI** runs automatically (`lint` → `tsc --noEmit` → `test` → `build`).
2. When CI turns green on `main`, **CD** starts automatically:
   - `build-and-push` builds the image and pushes `ghcr.io/raveniqu/vet-clinic-server:latest` (creating the GHCR package for the first time).
   - `deploy` validates env vars, joins Tailscale via OIDC, pings the VPS, and triggers Dokploy.
   - `cleanup` runs after `build-and-push` (nothing to prune on run #1).

### 6.2 One-time post-first-push step: grant GHCR Package Admin

The GHCR package only exists **after** the first `build-and-push` succeeds. Immediately after that first run:

1. Open **GitHub → `raveniqu` → Packages → `vet-clinic-server` → Package settings**.
2. Confirm **Danger Zone → Visibility** is **Private**.
3. Under **Manage Actions access**, click **Add Repository**, select **`raveniqu/vet-clinic-server`**, and set its role to **Admin**.

Why this is mandatory: `cleanup` authenticates with `GITHUB_TOKEN`, which routes package version `DELETE` requests to `/users/{owner}/packages/...`. Without the **Admin** role on the package, every delete returns `404` and `ghcr-cleanup-action` silently treats it as "already deleted" while stale untagged images accumulate. (If the package is ever deleted and recreated, repeat this step.)

### Verify Step 6

1. **GitHub Actions runs:** In **Actions**, verify:
   - `CI` completed green on `main` (all 7 steps passed).
   - `CD` triggered automatically and completed green across `build-and-push`, `deploy` (logs show `HTTP 200` from Dokploy), and `cleanup`.
2. **GHCR visibility & Admin access:** In **GitHub → Packages → `vet-clinic-server`**, confirm the **Private** badge is shown and **Manage Actions access** lists `raveniqu/vet-clinic-server` as **Admin**.
   - *Follow-up check on your **second** merge to `main`:* open **Packages → `vet-clinic-server` → Versions** and confirm the previous untagged manifest was deleted rather than accumulating.
3. **Dokploy container startup:** In Dokploy → `vet-clinic-server-dev` → **Deployments** and **Logs**, confirm the deployment succeeded and logs include `Server listening on port 3000` (no `Database startup check failed` or `Invalid environment configuration` errors).
4. **Live HTTP smoke test:**

   ```bash
   curl -i https://<your-dev-api-domain>/api/v1/health
   ```

   **Pass:** returns `HTTP/2 204` (empty body) with security headers (`x-content-type-options: nosniff`, `cache-control: no-store`).

---

## Step 7 — Cutting a Production Release

`release.yml` intentionally has **no CI gate** and **no auto-deploy**.

1. Confirm the commit you want to release has already passed **CI** on `main` (and been verified on DEV).
2. Tag and push a semver tag prefixed with `v`:

```bash
git checkout main && git pull --ff-only
git tag v1.0.0
git push origin v1.0.0
```

1. Watch the **Release** workflow push `ghcr.io/raveniqu/vet-clinic-server:1.0.0` (`:latest` stays untouched so DEV is unaffected).
2. Apply any required production database schema changes before/during rollout.
3. In the **production** Dokploy application, update the Docker image tag to `1.0.0` (`ghcr.io/raveniqu/vet-clinic-server:1.0.0`) and click **Deploy**.

### Verify Step 7

1. **GHCR tags:** In **GitHub → Packages → `vet-clinic-server` → Versions**, confirm the new immutable tag `1.0.0` exists **and** `:latest` was not moved by the release run.
2. **Production rollout:** In Dokploy's production app **Logs**, confirm `Server listening on port 3000`.
3. **Live HTTP smoke test:**

   ```bash
   curl -i https://<your-prod-api-domain>/api/v1/health
   ```

   **Pass:** returns `HTTP/2 204`.

---

## Troubleshooting

| Symptom                                                                | Likely Cause                                                             | Fix                                                                                                                                                                                                                            |
|------------------------------------------------------------------------|--------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `Connect to Tailscale` fails with OIDC token exchange error            | Subject or Custom claim mismatch, or missing `auth_keys` scope           | Check **Tailscale Admin → Settings → Trust credentials** — Tailscale logs exact rejection reasons on the credential entry (not in the API response). Confirm Subject uses GitHub's immutable claim format `repo:raveniqu@357283407/vet-clinic-server@1472303417:ref:refs/heads/main`. |
| `requested tags [tag:ci] are invalid or not permitted`                 | `tag:ci` missing from `tagOwners` or not selected on the OIDC credential | Add `"tag:ci": ["autogroup:admin"]` to `tagOwners` in ACLs and verify `tag:ci` is attached to the Trust credential.                                                                                                            |
| `tailscale ping` times out in `Connect to Tailscale`                   | Tailscale ACL blocks `tag:ci` → VPS, or wrong `DOKPLOY_VPS_TAILSCALE_IP` | Verify the ACL rule allows `tag:ci` → `<VPS_TAILSCALE_IP>:443` and confirm the VPS is online in `tailscale status`.                                                                                                            |
| `curl` to the `ts.net` URL times out / connection refused  | `tailscale serve` off, or ACL blocks `tag:ci` → VPS:443                | Run `tailscale serve status` on the VPS; verify the ACL rule (Step 1.2) — serve still listens on `tailscale0:443`.                                                                                                              |
| TLS / certificate error reaching the `ts.net` URL         | Tailnet HTTPS Certificates not enabled, or cert still provisioning      | Enable in **Tailscale Admin → DNS → HTTPS Certificates** (Step 2.2), wait a minute, re-check `tailscale serve status`.                                                                                                             |
| `curl` returns `HTTP 401` JSON `{"message":"Unauthorized"}`            | Invalid or revoked `DOKPLOY_API_KEY`                                     | Regenerate key in Dokploy → Settings → Profile → API/CLI Keys and update the GitHub secret.                                                                                                                                    |
| `curl` returns `HTTP 404` or `400` from Dokploy                        | Wrong `DOKPLOY_APP_ID` or `DOKPLOY_URL`                                  | Verify `DOKPLOY_APP_ID` matches the application ID in Dokploy and `DOKPLOY_URL` has the panel origin only.                                                                                                                     |
| Dokploy deploy fails with `unauthorized` / `denied` pulling GHCR image | Missing/expired `read:packages` PAT in Dokploy registry                  | Re-test the GHCR registry in Dokploy → Settings → Registry (Step 3) and confirm the app selects that registry.                                                                                                                 |
| DEV container crashes on boot (`exit 1`)                               | Missing/invalid env var or DB unreachable / `db.ro` not read-only        | Read container logs in Dokploy: `loadConfig` prints exact schema errors, and `waitForDbReady` logs connection or `default_transaction_read_only` errors.                                                                       |
| `cleanup` reports success, but untagged GHCR versions pile up          | Repo lacks **Admin** role on the GHCR package                            | Repeat Step 6.2 (**Package settings → Manage Actions access → Admin**). If User-owned package `404`s persist, switch `cleanup` token to a Classic PAT (`write:packages`, `delete:packages`).                                   |
