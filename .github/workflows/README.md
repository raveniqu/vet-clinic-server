# CI/CD Setup Handbook (`vet-clinic-server`)

End-to-end guide covering why each workflow step exists and how to configure and verify every prerequisite **before** and **through** GitHub Actions activation.

Architectural rationale lives in [`docs/adr/0004-ci-cd-ghcr-and-tailscale-dokploy-deploy.md`](../../docs/adr/0004-ci-cd-ghcr-and-tailscale-dokploy-deploy.md).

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
        │                ──► curl --resolve <panel-host>:443:<vps-ts-ip>
        │                ──► Traefik Basic Auth ──► Dokploy POST /api/application.deploy
        │                ──► DEV app pulls :latest
        └─► cleanup ──► prune untagged & stale GHCR versions (keeps semver tags)

Push git tag vX.Y.Z
  └─► Release (release.yml)
        └─► build-and-push ──► ghcr.io/raveniqu/vet-clinic-server:X.Y.Z (no :latest)
              └─► Manual tag bump + Deploy in production Dokploy app
```

---

## Workflow Anatomy — Why Each Step Exists

### `ci.yml` — Fast Verification Gate on `main`

- **Triggers (`push: branches: ["main"]`, `workflow_dispatch`):** Validates every merge/push to `main` and allows on-demand reruns. `pull_request` is omitted because developers run the done-gate locally before merging.
- **`permissions: contents: read`:** Least privilege — CI only reads source code and never writes packages or tokens.
- **`concurrency` (`cancel-in-progress: true`):** Supersedes stale CI runs when commits land on `main` back-to-back, saving runner minutes.
- **Checkout (`actions/checkout@v7`):** Fetches the commit under test.
- **Install Bun (`oven-sh/setup-bun@v2`, `bun-version: "1.4.x"`):** Pins CI to the same Bun minor as `Dockerfile` (`FROM oven/bun:1.4`) so runtime/compiler behavior matches the production binary.
- **Install dependencies (`bun install --frozen-lockfile`):** Fails if `bun.lock` drifted from `package.json`, guaranteeing reproducible builds.
- **Lint (`bun run lint`):** Enforces Biome formatting and lint rules before spending time on typechecking/tests.
- **Typecheck (`bunx tsc --noEmit`):** Catches strict TypeScript errors (`noUncheckedIndexedAccess`, etc.) that `bun build` and `bun test` can miss or strip differently — mirrors the `AGENTS.md` done-gate.
- **Run unit tests (`bun run test`):** Runs fast unit and in-process route tests while excluding `**/*.integration.test.ts` (which require Docker/Testcontainers).
- **Build (`bun run build`):** Verifies the standalone binary compilation (`bun build --compile`) succeeds before handing off to CD's Docker build.

### `cd.yml` — DEV Image Publishing, Deploy Trigger, and Registry Cleanup

- **Trigger (`workflow_run: ["CI"]`, `types: [completed]`):** Decouples image publishing from `ci.yml` so broken commits never build/push Docker images.
- **`if: conclusion == 'success' && head_branch == 'main'` (on both `build-and-push` and `deploy`):** Load-bearing tag-hijack guard. `workflow_run` executes in the default-branch context even if someone manually ran `ci.yml` via `workflow_dispatch` on a feature branch (or if `pull_request` is ever re-added); without `head_branch == 'main'`, a non-main branch could overwrite `:latest` and deploy to DEV.
- **Top-level `concurrency` (keyed on `head_sha`, `cancel-in-progress: true`):** Distinct commits build independently; re-running the same SHA supersedes an in-flight build of that SHA.
- **Job `build-and-push`:**
  - **Checkout (`ref: head_sha`):** Checks out the exact commit CI verified rather than whatever `main` moved to since CI started.
  - **Log in to GHCR (`docker/login-action@v4`):** Authenticates to `ghcr.io` with the short-lived `GITHUB_TOKEN` (`packages: write`).
  - **Docker metadata (`docker/metadata-action@v6`, `flavor: latest=false`, `type=raw,value=latest,enable={{is_default_branch}}`):** Generates OCI labels and explicitly mints `:latest` only for the default branch (`latest=false` prevents implicit `:latest` tagging).
  - **Build and push image (`docker/build-push-action@v7`):** Builds the multi-stage distroless `Dockerfile` and pushes `ghcr.io/raveniqu/vet-clinic-server:latest`.
- **Job `deploy`:**
  - **`needs: build-and-push`:** Never asks Dokploy to pull an image before the new `:latest` is pushed.
  - **`permissions: id-token: write`:** Job-scoped override (least privilege) — allows requesting a GitHub OIDC JWT for Tailscale while removing `contents` and `packages` permissions from the deploy job.
  - **`concurrency` (`group: dokploy-dev-deploy`, `cancel-in-progress: false`):** Serializes DEV rollouts so rapid merges queue rather than cancel mid-trigger or race restarts.
  - **Validate deploy configuration:** Fails in ~1 second with a clear list of missing secret/variable names before installing Tailscale.
  - **Connect to Tailscale (`tailscale/github-action@v4` with OIDC + `ping`):** Joins the tailnet as a pre-approved ephemeral `tag:ci` node with zero static Tailscale secret; `ping` waits until peer keys propagate to the VPS so `curl` doesn't race node registration.
  - **Trigger Dokploy DEV deploy (`curl --resolve` + `--user` + `x-api-key`):** Dokploy doesn't auto-deploy on GHCR pushes. `--resolve <panel-host>:443:<vps-ts-ip>` routes strictly over Tailscale while keeping Traefik hostname routing and TLS certificate verification intact; `--user` sends Traefik HTTP Basic Auth without leaking base64 strings into shell logs; `x-api-key` authenticates to Dokploy's deploy API.
- **Job `cleanup`:**
  - **`needs: build-and-push`, `permissions: packages: write`:** Runs in parallel with `deploy` once the new image is live.
  - **Prune stale image versions (SHA-pinned `dataaxiom/ghcr-cleanup-action`):** Deletes untagged manifests left behind each time `:latest` moves and caps old tagged images (`keep-n-tagged: 3`), while excluding semver release tags (`^v?\d+\.\d+\.\d+$`) so production rollbacks remain intact. SHA-pinned against supply-chain tag tampering.

### `release.yml` — Production Immutable Image Publisher

- **Trigger (`push: tags: ["v*"]`):** Separate from `cd.yml` because tag pushes don't fire `ci.yml` (`push: branches: ["main"]`) and `workflow_run` hides the tag ref behind `refs/heads/main`. Intentionally has no CI gate (procedural: tag only CI-green `main` commits) and no deploy step (production advances deliberately via manual tag bump in Dokploy).
- **`concurrency` (keyed on `github.ref`):** Each release tag builds independently.
- **Checkout → Log in to GHCR → Docker metadata (`flavor: latest=false`, `type=semver,pattern={{version}}`) → Build and push:** Publishes `ghcr.io/raveniqu/vet-clinic-server:<X.Y.Z>` without touching `:latest` (so DEV is never silently affected by a release tag).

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
   - **Subject:** `repo:raveniqu/vet-clinic-server:ref:refs/heads/main`
   - **Custom claims (optional, stricter):** `job_workflow_ref` = `raveniqu/vet-clinic-server/.github/workflows/cd.yml@refs/heads/main`
   - **Scopes:** Check **Auth Keys → Write** (`auth_keys`)
   - **Tags:** Select `tag:ci`
4. Click **Generate credential**.
5. Copy both generated values (you can view them again later in Trust credentials):
   - **Client ID** → will become GitHub secret `TS_OAUTH_CLIENT_ID`
   - **Audience** (format: `api.tailscale.com/<client-id>`) → will become GitHub secret `TS_AUDIENCE`

### Verify Step 1

1. **VPS reachable over Tailscale:**

   ```bash
   tailscale ping <VPS_TAILSCALE_IP>
   ```

   **Pass:** prints `pong from <vps-name> (<VPS_TAILSCALE_IP>) ...`.
2. **ACL scoping:** In **Tailscale Admin → Access controls → Preview rules**, select `tag:ci` as the source:
   - **Pass:** `<VPS_TAILSCALE_IP>:443` is **allowed**, and unrelated ports on the VPS (e.g. `22`, `5433`) and other devices are **not allowed** (if they are allowed, a broad `src: ["*"]` rule is still overriding it).
3. **OIDC credential:** In **Settings → Trust credentials** (filter `Client type: OIDC`), confirm the entry lists **Scopes:** `auth_keys (write)`, **Tags:** `tag:ci`, and **Subject:** `repo:raveniqu/vet-clinic-server:ref:refs/heads/main`.

---

## Step 2 — Preflight Check from Your Machine (over Tailscale)

Before wiring GitHub Actions, confirm from your Tailscale-connected machine that Traefik on the VPS accepts HTTPS on port `443` over Tailscale with valid TLS and Basic Auth:

```bash
PANEL_HOST="dokploy.yourdomain.com"   # hostname part of DOKPLOY_URL, no https://
VPS_TS_IP="100.x.y.z"                 # from Step 1.1

curl -i \
  --resolve "${PANEL_HOST}:443:${VPS_TS_IP}" \
  --user "<BASIC_AUTH_USER>:<BASIC_AUTH_PASS>" \
  "https://${PANEL_HOST}/api/trpc"
```

### Verify Step 2

- **Pass:**
  - TLS handshake succeeds **without** `-k` / `--insecure` (confirms Traefik serves a publicly trusted certificate for `$PANEL_HOST` on `tailscale0:443`).
  - Response is `HTTP/2 401` with `content-type: application/json`, body `{"message":"Unauthorized"}`, and **no** `www-authenticate: Basic` header — that `401` comes from Dokploy itself (because `x-api-key` was omitted), proving Tailscale, TLS, and Traefik Basic Auth all succeeded and Cloudflare was bypassed (no `cf-ray` header).
- **Fail signals:**
  - `401` with `www-authenticate: Basic` and plain-text `401 Unauthorized` → Traefik Basic Auth rejected the username/password.
  - `403` with `cf-ray` header → request hit Cloudflare instead of the VPS Tailscale IP (check `--resolve` and `VPS_TS_IP`).
  - Connection hangs/times out → check VPS firewall (e.g. `ufw status`) to ensure TCP `443` is allowed on `tailscale0`.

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
```

Operational notes from the codebase:

- **Startup DB check:** [`src/index.ts`](../../src/index.ts) runs `waitForDbReady(db)` before listening (retries up to 30s and asserts `db.ro` reports `default_transaction_read_only = on`). A misconfigured DB URL or network exits with code `1` loudly in container logs.
- **Health endpoint:** [`src/shared/http/health-plugin.ts`](../../src/shared/http/health-plugin.ts) serves `GET /api/v1/health` → `204 No Content`. (The image is distroless with no `curl`/`sh`, so configure HTTP health checks at the proxy/external layer rather than inside the container.)
- **Graceful shutdown:** [`src/index.ts`](../../src/index.ts) drains connections on `SIGTERM` with an `11s` forced-exit timer. If you configure a stop grace period in Dokploy's Swarm/Advanced settings, set `stop_grace_period` ≥ `15s` so Docker does not send `SIGKILL` at the 10s default.

### 4.4 Collect Dokploy values for GitHub Actions

1. **Application ID (`DOKPLOY_APP_ID`):** Open the new app in Dokploy and copy its ID from the URL (`.../services/application/<DOKPLOY_APP_ID>`) or the **Advanced / Deployments** view.
2. **Panel URL (`DOKPLOY_URL`):** Base URL of your Dokploy panel with no trailing slash (e.g. `https://dokploy.yourdomain.com`).
3. **API Key (`DOKPLOY_API_KEY`):** Reuse your existing key or create one in **Dokploy → Settings → Profile → API/CLI Keys**. Remember this key is instance-wide; treat it as high-value.
4. **Traefik Basic Auth (`DOKPLOY_BASIC_AUTH_USERNAME` / `DOKPLOY_BASIC_AUTH_PASSWORD`):** The same credentials verified in Step 2.

### Verify Step 4

1. **Provider & Registry:** Dokploy app → **General** shows Docker image `ghcr.io/raveniqu/vet-clinic-server:latest`, GHCR registry selected, Auto Deploy off.
2. **Domain DNS:**

   ```bash
   dig +short <your-dev-api-domain>
   ```

   **Pass:** returns your VPS IP or Cloudflare proxy IPs (not empty / `NXDOMAIN`).
3. **Environment completeness:** Confirm in Dokploy's **Environment** tab that `DATABASE_RW_URL`, `DATABASE_RO_URL`, `TAX_ID_ENCRYPTION_KEY` (64 hex chars), `TAX_ID_HMAC_KEY` (≥ 64 hex chars), `CORS_ORIGINS`, `PORT=3000`, and `NODE_ENV=production` are all saved (no blank values or unreplaced `<...>` placeholders).
4. **API key listed:** Dokploy → **Settings → Profile → API/CLI Keys** shows the key you plan to use as active. (Do not click **Deploy** yet — the GHCR image does not exist until Step 6.)

---

## Step 5 — Configure GitHub Repository Secrets & Variables

Open **GitHub → `raveniqu/vet-clinic-server` → Settings → Secrets and variables → Actions**.

### Repository Secrets (`Secrets` tab)

| Name                          | Value                                                           | Used by             |
|-------------------------------|-----------------------------------------------------------------|---------------------|
| `TS_OAUTH_CLIENT_ID`          | Tailscale OIDC Client ID from Step 1.3                          | `cd.yml` (`deploy`) |
| `TS_AUDIENCE`                 | Tailscale OIDC Audience (`api.tailscale.com/...`) from Step 1.3 | `cd.yml` (`deploy`) |
| `DOKPLOY_VPS_TAILSCALE_IP`    | VPS Tailscale IPv4 (`100.x.y.z`) from Step 1.1                  | `cd.yml` (`deploy`) |
| `DOKPLOY_API_KEY`             | Dokploy instance API key from Step 4.4                          | `cd.yml` (`deploy`) |
| `DOKPLOY_BASIC_AUTH_USERNAME` | Traefik Basic Auth username for Dokploy panel                   | `cd.yml` (`deploy`) |
| `DOKPLOY_BASIC_AUTH_PASSWORD` | Traefik Basic Auth password for Dokploy panel                   | `cd.yml` (`deploy`) |

### Repository Variables (`Variables` tab)

| Name             | Value                                                 | Used by             |
|------------------|-------------------------------------------------------|---------------------|
| `DOKPLOY_URL`    | Panel base URL, e.g. `https://dokploy.yourdomain.com` | `cd.yml` (`deploy`) |
| `DOKPLOY_APP_ID` | DEV Dokploy Application ID from Step 4.4              | `cd.yml` (`deploy`) |

> Neither `ci.yml` nor `release.yml` requires any custom secrets or variables — `release.yml` uses the built-in `GITHUB_TOKEN`.

### Verify Step 5

Run from your local repo directory with `gh` CLI (or check the GitHub UI):

```bash
gh secret list
gh variable list
```

- **Pass:** `gh secret list` shows all **6** secret names (`TS_OAUTH_CLIENT_ID`, `TS_AUDIENCE`, `DOKPLOY_VPS_TAILSCALE_IP`, `DOKPLOY_API_KEY`, `DOKPLOY_BASIC_AUTH_USERNAME`, `DOKPLOY_BASIC_AUTH_PASSWORD`), and `gh variable list` shows `DOKPLOY_URL` (starts with `https://`, no trailing `/`) and `DOKPLOY_APP_ID` (exact match to Step 4.4).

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
| `Connect to Tailscale` fails with OIDC token exchange error            | Subject or Custom claim mismatch, or missing `auth_keys` scope           | Check **Tailscale Admin → Settings → Trust credentials** — Tailscale logs exact rejection reasons on the credential entry (not in the API response). Confirm Subject is `repo:raveniqu/vet-clinic-server:ref:refs/heads/main`. |
| `requested tags [tag:ci] are invalid or not permitted`                 | `tag:ci` missing from `tagOwners` or not selected on the OIDC credential | Add `"tag:ci": ["autogroup:admin"]` to `tagOwners` in ACLs and verify `tag:ci` is attached to the Trust credential.                                                                                                            |
| `tailscale ping` times out in `Connect to Tailscale`                   | Tailscale ACL blocks `tag:ci` → VPS, or wrong `DOKPLOY_VPS_TAILSCALE_IP` | Verify the ACL rule allows `tag:ci` → `<VPS_TAILSCALE_IP>:443` and confirm the VPS is online in `tailscale status`.                                                                                                            |
| `curl` returns `HTTP 401` with `www-authenticate: Basic`               | Wrong Traefik Basic Auth credentials                                     | Re-verify `DOKPLOY_BASIC_AUTH_USERNAME` / `DOKPLOY_BASIC_AUTH_PASSWORD` via Step 2 preflight.                                                                                                                                  |
| `curl` returns `HTTP 401` JSON `{"message":"Unauthorized"}`            | Invalid or revoked `DOKPLOY_API_KEY`                                     | Regenerate key in Dokploy → Settings → Profile → API/CLI Keys and update the GitHub secret.                                                                                                                                    |
| `curl` returns `HTTP 404` or `400` from Dokploy                        | Wrong `DOKPLOY_APP_ID` or `DOKPLOY_URL`                                  | Verify `DOKPLOY_APP_ID` matches the application ID in Dokploy and `DOKPLOY_URL` has the panel origin only.                                                                                                                     |
| Dokploy deploy fails with `unauthorized` / `denied` pulling GHCR image | Missing/expired `read:packages` PAT in Dokploy registry                  | Re-test the GHCR registry in Dokploy → Settings → Registry (Step 3) and confirm the app selects that registry.                                                                                                                 |
| DEV container crashes on boot (`exit 1`)                               | Missing/invalid env var or DB unreachable / `db.ro` not read-only        | Read container logs in Dokploy: `loadConfig` prints exact schema errors, and `waitForDbReady` logs connection or `default_transaction_read_only` errors.                                                                       |
| `cleanup` reports success, but untagged GHCR versions pile up          | Repo lacks **Admin** role on the GHCR package                            | Repeat Step 6.2 (**Package settings → Manage Actions access → Admin**). If User-owned package `404`s persist, switch `cleanup` token to a Classic PAT (`write:packages`, `delete:packages`).                                   |
