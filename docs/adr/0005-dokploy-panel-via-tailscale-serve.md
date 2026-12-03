---
status: accepted
date: 2026-12-03
---

# Serve the Dokploy panel on the tailnet via tailscale serve and retire its public domain

The Dokploy panel (admin UI and API) moves from its public HTTPS domain — Cloudflare-proxied, Traefik-routed, HTTP Basic Auth-protected — to `https://<my_vps>.tailffb0c3.ts.net`, published by `tailscale serve --bg http://localhost:3000` on the VPS (panel container port `3000`). Tailscale provisions and renews the Let's Encrypt certificate for the `ts.net` name itself, which also removes the panel's dependency on public-DNS HTTP-01 renewal. Access becomes tailnet-membership-only: the panel's public Dokploy domain and its Cloudflare DNS record are deleted, and the CD deploy trigger drops HTTP Basic Auth entirely — the GitHub runner joins the tailnet as an ephemeral `tag:ci` node (ADR-0004) and reaches the panel on `tailscale0:443`; the Dokploy `x-api-key` still gates the API. DEV API and app domains stay on Cloudflare (Apidog E2E and the public apps need them).

Migration order (each step verifiable before the next):

1. YEC's CD migrates to the Tailscale OIDC path first (its own trust credential; runbook in the YEC repo), so the panel lockdown never breaks the other project's deploys.
2. `tailscale serve` is enabled on the VPS and the panel is verified reachable at the `ts.net` URL.
3. Both repos' `cd.yml` switch `DOKPLOY_URL` to the `ts.net` URL and drop Basic Auth from the trigger; each repo watches one green CD run.
4. The panel's public domain is deleted in Dokploy — **this** is the step that actually closes the public surface, because until the router is gone Traefik still publicly routes the panel hostname on `:443` regardless of DNS.
5. The Cloudflare DNS record for the panel hostname is deleted last, as pure cleanup.

## Considered options

- **Keep the public domain, restrict the Traefik router to the tailnet subnet (`ipAllowList` 100.64.0.0/10) with DNS-01 certificates.** Rejected: the panel would remain a publicly listening router, and cert automation stays tied to the custom domain. `tailscale serve` removes the public listener entirely.
- **Connect straight to the panel's container port over Tailscale** (declined in ADR-0004 because it assumed the port is published on the host and bypasses TLS). Superseded: `tailscale serve` runs on the VPS itself, so it reaches the panel's local port regardless of public publication, and TLS is retained through the auto-provisioned `ts.net` certificate — the decline reasons no longer hold.
- **Keep HTTP Basic Auth in front of the served panel.** Declined: tailnet membership already gates access to the `ts.net` URL — the only principals are the user's devices, invited users, and ephemeral CI nodes (ACL-limited to the VPS on `tcp/443`) — and `x-api-key` still gates the API. Another auth layer would add secret churn against no new audience.

## Consequences

- **Both repos' `deploy` jobs depend on the `ts.net` URL.** `curl` keeps `--resolve <ts-host>:443:<vps-tailscale-ip>` so the runner never depends on MagicDNS propagation in the CI environment; the certificate is still validated against the `ts.net` hostname.
- **`DOKPLOY_BASIC_AUTH_USERNAME` / `DOKPLOY_BASIC_AUTH_PASSWORD` are deleted** from both repositories once the `ts.net` path is green.
- **The panel is unreachable from any device not on the tailnet.** Emergency panel access requires a tailnet-joined device.
- **`tailscaled` on the VPS becomes a dependency for panel access and deploys.** If the daemon stops, both break until it restarts; the serve config persists across reboots.
- **The panel's `:3000` binding must be checked at setup.** If the port is published on `0.0.0.0`, plain-HTTP panel access already exists on the VPS public IP (Cloudflare only fronts `:443`) — it must be loopback-bound or firewalled; `tailscale serve` reaches it via localhost either way.
- **YEC's CD must be green on the Tailscale path before the public domain is deleted**, or YEC's deploys break silently on their next merge.
