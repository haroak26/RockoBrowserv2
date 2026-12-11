# Deployment

Waitimo runs as several services from this repository:

| Piece                                | Host              | Config                              |
| ------------------------------------ | ----------------- | ----------------------------------- |
| App (Vite SPA + Pages Functions)     | Cloudflare Pages  | `wrangler.toml`, `functions/`       |
| WaitBase (`devbase.waitimo.com`) | Cloudflare Pages | `wrangler.toml`, `functions/` |
| Customer custom domains              | Cloudflare Pages  | `wrangler.tenant.toml`, `vite.tenant.config.ts` |
| Free workspace sites (`*.waitimo.site`) | Cloudflare Pages + Worker | `wrangler.tenant.toml`, `wrangler.site.toml`, `vite.tenant.config.ts` |
| MCP server (AI agents)               | Cloudflare Workers | `wrangler.mcp.toml`, `workers/mcp/` |
| Sandbox, Rocko Code + computer       | Daytona            | `DAYTONA_API_KEY`, `server/lib/daytona` |
| API (Express + Postgres)             | Render            | `render.yaml`                       |

Cloudflare Pages serves the built SPAs and owns the public origins. The Pages
Function at `functions/api/[[path]].ts` proxies `/api/*` to the Render service
named by the `API_ORIGIN` environment variable, so the browser always talks to
one origin and session/CSRF cookies work unchanged.

Pages projects keep tenant pages isolated from the app:

- `waitimo` (app) serves `waitimo.com`, 301s `www.waitimo.com` and
  `waitimo.co.uk` to `CANONICAL_ORIGIN`, hides production `*.pages.dev` behind
  a 404, and bundles the whole product (marketing, auth, dashboard, admin).
- `devbase` serves the same app bundle at `devbase.waitimo.com` (and keeps
  `/stack` available on the main app). The host opens on `/home`; `APP_HOSTS`
  lists `devbase.waitimo.com` and its legacy aliases so auth and product APIs
  stay enabled there. `launchboard.waitimo.com` has been removed.
- `waitimo-custom-domain` serves customer custom domains with `dist/tenant` —
  the tenant bundle built from `client/tenant` and `client/src/tenant`, which
  only contains public/member pages.
- `waitimo-site` serves every workspace's free `<slug>.waitimo.site` address
  with the same tenant bundle. Cloudflare Pages cannot attach wildcard custom
  domains, so `wrangler.site.toml` routes `*.waitimo.site/*` through a small
  front-door Worker that proxies to this project while the browser keeps the
  workspace hostname.

`PAGES_ROLE=tenant` makes the shared Pages middleware default-deny the API:
only public/member endpoints are proxied, so product sessions can never be
created on a white-label or workspace origin.

```
Browser ──▶ https://waitimo.com          (Pages project "waitimo")
                │  app bundle
                └─ /api/* ──▶ https://waitimo-api.onrender.com  (Render)
                                   └─ Neon Postgres + Neon Object Storage
Browser ──▶ https://customer.com         (Pages project "waitimo-custom-domain")
                │  tenant bundle (public/member pages only)
                └─ /api/public/*, /api/communities/*/member/* ──▶ same Render API
Browser ──▶ https://acme.waitimo.site    (Worker ──▶ Pages project "waitimo-site")
                │  tenant bundle (public/member pages only)
                └─ same public/member API surface
```

## 1. Backend — Render

1. In the Render dashboard choose **New → Blueprint** and point it at this
   repository. Render reads `render.yaml` and creates the `waitimo-api` web
   service on the free plan in Frankfurt.
2. Fill in every `sync: false` secret while creating the Blueprint:
   - `DATABASE_URL` — Neon connection string
   - `SESSION_SECRET`, `ENCRYPTION_KEY`
   - `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` — Neon Object Storage
   - `AWS_ACCESS_KEY_ID_PROD`, `AWS_SECRET_ACCESS_KEY_PROD` — optional
     production storage overrides; fall back to the keys above when unset
   - `RESEND_API_KEY`
   - `LIQUID_API_KEY` — required for Rocko, Arc Triage and Arc Create
   - `DAYTONA_API_KEY` — Daytona project API key for the sandbox, Rocko Code
     and the computer (see section 5). This is the primary provider.
   - `SANDBOX_API_URL`, `SANDBOX_API_KEY` — Optional Cloudflare Sandbox
     fallback bridge deployed in its own Cloudflare account. See section 6.
   - `PARALLEL_API_KEY` — optional; enables Rocko's web search
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — optional; enables
     "Continue with Google". The Google Cloud console client (type: Web
     application) needs the authorized redirect URI
     `<PUBLIC_URL>/api/auth/v2/google/callback`
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
   - `ALLOW_AUTH`, `AUTH_ACCESS_REASON` — optional auth availability control
3. Deploy and confirm `https://<service>.onrender.com/api/health` returns OK.
4. Copy the service URL — it becomes `API_ORIGIN` in step 2.

Pushes to `main` auto-deploy the API (`autoDeploy: true`). The
`buildFilter.ignoredPaths` list keeps frontend-only changes from rebuilding the
service. Migrations are **not** run automatically.

For production, set `DATABASE_URL_PROD` to the **direct** Neon URL (not the
`-pooler` host) and apply migrations before the new API serves traffic. Data
migrations must be verified manually: `0075_community_launch.sql` only stamps
communities that existed before the launch release, and it is one-shot. If the
database was provisioned with `drizzle-kit push`, run the data migrations
before `scripts/stamp-migrations.ts --apply`; stamping does not execute SQL.

### Deploy-time schema gate

Production does not create or repair schema at boot. `server/lib/schema-version.ts`
reads `schema_versions` before the server starts listening and refuses to boot
when the database is behind `EXPECTED_SCHEMA_VERSION`. The failure is
intentional: fix it by running the migrations, not by restarting.

1. Apply migrations with the direct production URL:
   ```bash
   DATABASE_URL="$DATABASE_URL_PROD" npm run db:migrate
   ```
2. Confirm the newest row:
   ```sql
   SELECT max(version) FROM schema_versions;
   ```
3. Deploy the API. Boot logs `Database schema version verified`; `/api/health`
   includes `schemaVersion` and `expectedSchemaVersion`.

Platforms that publish by diffing the development schema into production
(Replit managed publishing) create the tables but never copy the
`schema_versions` data rows. Boot therefore also checks the real shape of the
newest tables (`code_workspaces`, `code_workspace_files.kind`, `rocko_chats`)
and stamps `EXPECTED_SCHEMA_VERSION` when that shape already matches, so a
correct schema is not blocked by missing bookkeeping. A genuinely drifted
database still fails the gate.

Every schema migration must insert its own `schema_versions` row and bump
`EXPECTED_SCHEMA_VERSION`. `ALLOW_RUNTIME_SCHEMA_GUARDS=1` exists only for an
explicit emergency repair; `SKIP_SCHEMA_CHECK=1` skips the boot check for
diagnostics and must not be used for a normal deploy.

## 2. Frontend — Cloudflare Pages

Create five Pages projects connected to this GitHub repository:

| Project                 | Build command            | Output         | Purpose                  |
| ----------------------- | ------------------------ | -------------- | ------------------------ |
| `waitimo`               | `npm run build:client`   | `dist/public`  | App + waitimo.com        |
| `devbase`               | `npm run build:client`   | `dist/public`  | WaitBase + devbase.waitimo.com |
| `waitimo-custom-domain` | `npm run build:tenant`   | `dist/tenant`  | Customer custom domains  |
| `waitimo-site`          | `npm run build:tenant`   | `dist/tenant`  | Free `*.waitimo.site` sites |
| `waitimo-auth`          | `npm run build:auth`     | `dist/auth`    | Auth + onboarding on auth.waitimo.com |

Use framework preset **None** and root directory `/` for every project.
Configure the build command and output directory **in each workspace's
dashboard** — the root `wrangler.toml` intentionally omits
`pages_build_output_dir` so it cannot become the source of truth for the
tenant project and override its build settings.

Environment variables (Production **and** Preview):

| Variable             | Value                                              |
| -------------------- | -------------------------------------------------- |
| `API_ORIGIN`         | Render service URL, e.g. `https://waitimo-api.onrender.com` |
| `CANONICAL_ORIGIN`   | `https://waitimo.com` (app project)                |
| `NODE_VERSION`       | `22` (optional; default is fine)                   |
| `PAGES_DEV_REDIRECT` | `off` to serve pages.dev previews; default returns 404 (app projects) |
| `PAGES_ROLE`         | `app` on `waitimo`, `devbase` and `waitimo-auth`; `tenant` on the other two |
| `APP_HOSTS`          | `devbase.waitimo.com` on `devbase`; `auth.waitimo.com` on `waitimo-auth` |
| `PAGES_DEV_HOST`     | the project's Pages subdomain (`waitimo-launchboard.pages.dev` is retained by Cloudflare after the project rename) on `devbase`; `waitimo-auth.pages.dev` on `waitimo-auth` |
| `ALLOW_AUTH`         | `disabled` closes the credential flow at the edge; unset or `enabled` allows it. Set on `waitimo` **and** `waitimo-auth` |
| `AUTH_ACCESS_REASON` | optional note shown on `/auth/unavailable` while `ALLOW_AUTH` is disabled |

`ALLOW_AUTH` is read by both the Pages middleware and the API, so marketing can
stay live while sign-in, sign-up and onboarding are closed. With
`ALLOW_AUTH=disabled` on the app and auth projects:

- `/auth/*` and the member sign-in pages redirect to `/auth/unavailable`;
- `/workspaces`, `/account`, `/onboarding`, `/team`, `/private` and `/boards`
  redirect to `/auth/unavailable`;
- auth API calls return `403` (logout and the auth status probe stay reachable);
- `/api/config` is rewritten with `authEnabled: false`, so marketing headers and
  pricing CTAs show "Auth Unavailable" instead of "Get Started".

Public marketing, docs, changelog and workspace waitlist/community pages keep
working. Changing a Pages environment variable only applies to new deployments,
so redeploy the project after saving the value. Set the same variable on
`waitimo-auth` as well; otherwise direct visits to `auth.waitimo.com` still open
the sign-in form.

`functions/` is deployed automatically with every project, so `/api/*` starts
proxying as soon as `API_ORIGIN` is set. The tenant projects' middleware
(`PAGES_ROLE=tenant`) only allows the public/member API surface. The auth
project only allows the credential/onboarding API surface; see below. Local
development of the proxy: copy `.dev.vars.example` to `.dev.vars`, run the API
(`npm run dev`), then:

```sh
npm run build:client && npx wrangler pages dev dist/public   # app
npm run build:tenant && npx wrangler pages dev dist/tenant   # customer domains
```

Localhost and Replit/Repl preview hosts (`*.replit.dev`, `*.replit.app`,
`*.repl.co`) are development hosts. Auth links stay on the current origin
there instead of redirecting to `auth.waitimo.com`, so the full sign-in and
onboarding flow can be exercised against the dev server.

### Alternative: deploy from GitHub Actions

`.github/workflows/deploy-cloudflare-pages.yml` builds and deploys Pages on
every push to `main` that touches frontend files. Add these repository secrets:

- `CLOUDFLARE_API_TOKEN` — token with the **Cloudflare Pages: Edit** permission
- `CLOUDFLARE_ACCOUNT_ID`

The workflow deploys the app (`waitimo`) only. `devbase`, `waitimo-auth`,
`waitimo-custom-domain` and `waitimo-site` use Cloudflare's Git integration
(`npm run build:client` / `npm run build:auth` / `npm run build:tenant` with
the matching output directory), so they build themselves on every push.

Use one path only: if the Pages project's Git integration is enabled, disable
the workflow (or vice versa) to avoid deploying twice per push.

### Standalone auth and onboarding

`waitimo-auth` serves only the credential flow and first-workspace onboarding at
`https://auth.waitimo.com`. It shares the session cookie with the app through
`SESSION_COOKIE_DOMAIN=.waitimo.com`, so sign-in, email verification, 2FA,
password reset and onboarding can hand off to `waitimo.com` without a second
login.

- `waitimo-auth` is Git-connected to this repository like the other projects.
  Cloudflare builds `npm run build:auth` with output `dist/auth` on every push
  to `main`; there is no manual workflow or CLI deploy step.
- `AUTH_PUBLIC_URL=https://auth.waitimo.com` must be set on Render so reset and
  verification emails land on the auth host.
- The auth project's middleware only proxies `/api/auth/*`, `/api/config`,
  `/api/csrf`, `/api/me`, `/api/onboarding/*`, `/api/projects/autofill` and
  `/api/objects/*`. Dashboard, billing and public/member APIs return 404.
- Unknown paths on the auth host redirect to `https://waitimo.com`; `/` redirects
  to `/auth/login`. Production `*.pages.dev` URLs should return 404, so do not
  set `PAGES_DEV_REDIRECT=off` in the production environment.
- Auth HTML and assets ship strict security headers from
  `client/auth/public/_headers`: CSP with `frame-ancestors 'none'`, HSTS,
  `X-Frame-Options: DENY`, no-referrer, noindex and no-store HTML. The Pages
  Function applies the same headers on responses it rewrites.
- `robots.txt` disallows the whole origin; the app's marketing files are never
  copied into this bundle.

## 3. Custom domain and email

1. In the Pages project add `waitimo.com` (and `www`) as custom domains; make
   `waitimo.com` canonical and let the middleware redirect the rest.
2. Add `devbase.waitimo.com` to the `devbase` project and point its DNS
   CNAME at the project's Pages subdomain (proxied). The client opens the board
   automatically on that host while `/stack` stays available on the main app.
   `launchboard.waitimo.com` is retired.
3. Email uses two verified domains, both already the default:
   - `waitimo.site` — waitlist and community mail, sent as
     `<project-slug>@waitimo.site` with the sender name
     `<Project> Waitlist` or `<Project> Community`.
   - `systems.waitimo.com` — account, security, billing and team mail, sent as
     `noreply@systems.waitimo.com`.
   Verify both in Resend. Every system email
   embeds the Waitimo mark as an inline `Content-ID` attachment
   (`client/public/email-mark.png`, base64 in `server/email-mark-data.ts`), so
   Gmail and Outlook mobile render it even when remote images are blocked.
   Resend sends the attachment; the hosted image at
   `<PUBLIC_URL>/email-mark.png` is the fallback (`data:` URIs are stripped by
   Gmail and unsupported in Outlook for Windows, so they must not be used). Set `WAITIMO_EMAIL_LOGO_URL` to an uploaded image to override the
   built-in mark; regenerate the asset with `python3
   scripts/generate-email-mark.py && npm run email:mark`. Set `WAITLISTS_MAIL_DOMAIN`
   or `SYSTEM_FROM_EMAIL` only to move a sender somewhere else.
4. Add DMARC for **both** sender domains (start with `p=none` and reporting,
   then tighten):
   - `_dmarc.waitimo.com` covers `systems.waitimo.com`.
   - `_dmarc.waitimo.site` covers project mail. It is a separate zone, so the
     `waitimo.com` record does not align for it and its absence is a common
     reason waitlist/community mail is filed as spam. `npm run site:setup --
     --apply` creates it.
   Keep SPF and Resend's DKIM records in place for each domain. An unverified
   sender is rejected by the provider, so verify before the first real send.
5. `PUBLIC_URL` on Render must stay `https://waitimo.com` — confirmation,
   referral and OAuth links are generated from it.
6. If Stripe is enabled, point its webhook at
   `https://waitimo.com/api/billing/webhook` (the Pages proxy forwards it).

### Free workspace sites

Every workspace gets `https://<workspace-slug>.waitimo.site` on every plan,
with no DNS setup from the owner. The API resolves the subdomain to the
workspace's published community (or first published waitlist) and the tenant
bundle serves both `/c/:communitySlug` and `/w/:waitlistSlug`.

Cloudflare Pages does not support wildcard custom domains, so `wrangler.site.toml`
deploys a front-door Worker on `*.waitimo.site/*` that proxies to
`waitimo-site.pages.dev`. The Worker passes the request through unchanged, so
the tenant bundle resolves the original subdomain in the browser. The same
Worker also owns `waitimo.site/*` and 301s the bare domain (and
`www.waitimo.site`) to `waitimo.com`, preserving the path and query, so the
email zone never serves an "Unknown site" page.

```sh
# One-time provisioning: rename the old tenant project, create the site
# project, Worker, wildcard/apex DNS and routes. Requires a valid API token.
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...   npm run site:setup -- --apply
```

The site project's environment must set `API_ORIGIN` and `PAGES_ROLE=tenant`,
exactly like the custom-domain project. `CLOUDFLARE_SITE_PAGES_PROJECT`,
`WORKSPACE_SITE_DOMAIN` and `WORKSPACE_SITE_CNAME_TARGET` override the defaults
(`waitimo-site`, `waitimo.site`, `waitimo-site.pages.dev`).

### Customer custom domains

Projects on Business (unlimited) can connect their own domains. Hostnames
are provisioned on the **custom-domain** Pages project, never on the app
project, so the app bundle (marketing, auth, dashboard, admin) is physically
absent from customer domains.

- Add `CLOUDFLARE_API_TOKEN` (Pages:Edit), `CLOUDFLARE_ACCOUNT_ID` and
  `CLOUDFLARE_TENANT_PAGES_PROJECT` (`waitimo-custom-domain`) to the Render
  service. `CLOUDFLARE_PAGES_PROJECT` (`waitimo`) is only used by the migration
  script.
- `CUSTOM_DOMAIN_CNAME_TARGET` overrides the record value shown to customers
  (defaults to `cname.waitimo.com`, a DNS-only CNAME to
  `waitimo-custom-domain.pages.dev`).
- Customers add a CNAME at their DNS provider; Cloudflare issues the TLS
  certificate automatically. `GET /api/public/domain?host=...` resolves the
  hostname to the waitlist/community the tenant bundle renders at the domain
  root (and at `/w/:slug`, `/c/:slug`).
- `GET /api/public/domain/canonical?type=&slug=` is the lightweight lookup the
  app project's Pages middleware uses to 302 `/w/:slug` and `/c/:slug` to the
  connected domain before the SPA loads (edge-cached for 60s, misses included).
- The tenant middleware default-denies API traffic except public and member
  endpoints, and the API additionally rejects browser `Origin`s that are not
  `PUBLIC_URL`/`APP_ORIGINS` for `/api/auth/*` and `/api/internal/*`.

**Migrating existing domains** (created before the tenant project existed):

```sh
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... DATABASE_URL=... \
  npm run domains:migrate            # dry run, prints each hostname
... npm run domains:migrate -- --apply
```

Then tell each customer to repoint their CNAME at `cname.waitimo.com`
(apex domains may need the printed TXT record).

## 4. MCP server — Cloudflare Worker

`workers/mcp/index.ts` is a stateless remote Model Context Protocol server for
AI assistants and IDEs. It uses the official MCP TypeScript SDK with
Streamable HTTP and the Cloudflare-compatible JSON Schema validator.

- **Endpoint:** `https://mcp.waitimo.com/mcp`
- **Health:** `https://mcp.waitimo.com/health`
- **Config:** `wrangler.mcp.toml`
- **Fallback URL:** `https://waitimo-mcp.<account-subdomain>.workers.dev/mcp`

Deploy with a token that has **Workers Scripts:Edit**, **Workers
Routes:Edit**, and **DNS:Edit** on `waitimo.com`:

```sh
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run mcp:deploy
```

The custom-domain route in `wrangler.mcp.toml` creates `mcp.waitimo.com`
automatically. If the token cannot edit DNS, remove that route and use the
`workers.dev` URL printed by Wrangler.

Local development:

```sh
npm run mcp:dev          # http://localhost:8787/mcp
npm run mcp:deploy:dry   # bundle check, no upload
```

`.github/workflows/deploy-mcp.yml` deploys the Worker on every push that
changes `workers/mcp/` or `wrangler.mcp.toml`. Set
`CLOUDFLARE_MCP_API_TOKEN` (or reuse `CLOUDFLARE_API_TOKEN`) with Workers
Scripts:Edit, Workers Routes:Edit and DNS:Edit.

The server reads public data through `WAITIMO_API_ORIGIN` and Markdown/fact
files through `WAITIMO_SITE_ORIGIN` (both default to `https://waitimo.com`).

### MCP authentication

Users generate one rotating API key in **Account → MCP** (`/account/mcp`). The
key and MCP URL stay hidden until generated. Rotating creates a fresh key and
URL; revoking removes access immediately.

- Table: `mcp_api_keys` (migration `0090_mcp_api_keys.sql`)
- Key format: `wmcp_<random>`; only a SHA-256 hash is indexed, the raw key is
  encrypted with `ENCRYPTION_KEY` so the owner can copy it again
- API routes: `GET/POST/DELETE /api/mcp/key`
- API middleware: `server/mcp-auth.ts` accepts an OAuth access token or an
  MCP key via `Authorization: Bearer <key>`, `X-API-Key: <key>`, or `?key=<key>`
- The generated URL is `<MCP_PUBLIC_URL>/mcp?key=<key>`; set
  `MCP_PUBLIC_URL=https://mcp.waitimo.com` on Render
- ChatGPT and other OAuth clients discover
  `/.well-known/oauth-protected-resource` on the MCP host and
  `/.well-known/oauth-authorization-server` on waitimo.com

Public tools: `get_stack`, `get_launch`, `get_waitlist`, `get_community`,
`search_waitimo_docs`, `get_waitimo_page`, `get_waitimo_facts`.

Account tools (authenticated connection): `create_workspace`, `list_workspaces`,
`create_waitlist`, `list_waitlists`, `get_workspace_stats`,
`list_waitlist_members`, `set_waitlist_status`, `list_stack_choices`,
`create_launch`, `update_launch`, `delete_launch`.

`create_waitlist` accepts optional hero copy, content sections and signup form
fields, and always adds a required email field. `set_waitlist_status` publishes
or pauses a waitlist; closing is permanent and stays a dashboard-only action.

Resources: `waitimo://facts`, `waitimo://llms`, `waitimo://stack`.
Prompts: `plan_launch`, `write_waitlist_copy`.

`get_stack` also requires the API's `/api/featured` route to be deployed.
Launch write tools use the same plan limits, published-waitlist checks and
image rules as the web Stack composer.

### ChatGPT plugin

The ChatGPT plugin ships with the app Pages project:

- `client/public/.well-known/ai-plugin.json` — manifest
  (`auth: oauth`, `client_url: /oauth/authorize`,
  `authorization_url: /api/oauth/token`, scope `read write`)
- `client/public/openapi.json` — OpenAPI 3.0 spec for the public endpoints
  (`/api/featured`, `/api/public/workspaces/{workspaceSlug}/waitlists/{waitlistSlug}`,
  `/api/communities/{slug}`) and the OAuth account endpoints
  (`GET/POST /api/projects`, `/api/waitlists`,
  `/api/projects/waitlist-stats`, `/api/waitlists/{waitlistId}/subscribers`,
  `POST /api/waitlists`, `PATCH /api/waitlists/{waitlistId}/status`)

Both are excluded from the SPA function in `client/public/_routes.json` and
cached by `client/public/_headers`.

New ChatGPT connections use the MCP endpoint directly with OAuth:

- Protected resource metadata: `https://mcp.waitimo.com/.well-known/oauth-protected-resource`
- Authorization server metadata: `https://waitimo.com/.well-known/oauth-authorization-server`
- PKCE (`S256`), CIMD client metadata documents and refresh tokens are supported
- The static `waitimo-chatgpt` client remains available as a fallback

OAuth is served by the API:

- `GET/PUT /api/oauth/grants` — per-user pre-authorization for ChatGPT
- `GET /api/oauth/connections`, `DELETE /api/oauth/connections/:id`
- `POST /api/oauth/authorize` — creates a one-time code (signed-in session)
- `POST /api/oauth/deny`
- `POST /api/oauth/token` — `authorization_code` and `refresh_token` grants

Tables: `mcp_oauth_codes`, `mcp_oauth_tokens`, `mcp_oauth_grants`
(migration `0091_mcp_oauth.sql`). OAuth access tokens are restricted to the
workspace read and creation endpoints plus waitlist creation and status
changes. They cannot read `/api/mcp/key`, account or billing data, close or
delete a workspace or waitlist, or touch any other write surface.

Optional Render env (only for a static user-defined OAuth client):

```sh
CHATGPT_OAUTH_CLIENT_ID=waitimo-chatgpt
CHATGPT_OAUTH_CLIENT_SECRET=<openssl rand -hex 32>
CHATGPT_OAUTH_SCOPE=read write
# Extra redirect prefixes. The built-in list already covers the legacy
# ChatGPT plugin and the current /connector/oauth/ callbacks.
CHATGPT_OAUTH_REDIRECT_PREFIXES=
```

CIMD/PKCE connections need no client secret. Users approve access at
`/oauth/authorize` and manage or revoke it at `/account/connectors`.
Migration `0098_mcp_oauth_pkce.sql` adds the PKCE columns.

## 5. Daytona sandbox, Rocko Code and computer

Daytona is the provider for shell/files, Rocko Code workspaces, previews and
the Rocko Computer Linux desktop. Cloudflare Sandbox remains an explicit
bridge fallback.

- **Key:** `DAYTONA_API_KEY` — a Daytona **project** API key (`dtn_...`), not a
  Cloudflare token. Create it at <https://app.daytona.com> → API Keys.
- **Region:** `DAYTONA_TARGET` is optional. Leave it unset to use the
  organization's default region; set it to a concrete region ID from
  `daytona region list` only. Geo groups like `eu`/`us` are not create-capable
  region IDs. If a configured region is unavailable, the sandbox layer retries
  once with the organization default.
- **Providers:** `ROCKO_SANDBOX_PROVIDER=daytona`,
  `ROCKO_CODE_RUNTIME=daytona`, `ROCKO_COMPUTER_PROVIDER=daytona`. All three
  auto-detect Daytona when the key is set.
- **Size:** `ROCKO_DAYTONA_CPU` (2), `ROCKO_DAYTONA_MEMORY` (4 GiB),
  `ROCKO_DAYTONA_DISK` (10 GiB), `ROCKO_DAYTONA_IDLE_SECONDS` (900).

No bridge Worker or Docker is involved. The first use of a Daytona sandbox
installs Node 22, pnpm, Postgres, ripgrep and jq into it; the computer image
installs Google Chrome (or Chromium) on first use. Sandboxes pause after the
idle window and resume with their disk and memory intact.

Rocko Code gets signed Daytona preview URLs for the opencode server and the app
web port. The editor's Shell tab opens a real PTY in the same sandbox
(`sandbox.pty.attach`), so the terminal is interactive: it renders ANSI, keeps
a cursor and survives commands that need a TTY. The computer streams the desktop over Daytona's VNC WebSocket through
`/api/chat/rockbot/computer/:chatId/vnc` and reads the accessibility tree for
reliable, less blind clicking.

Daytona account limits are shared across running sandboxes. The default free
Starter tier includes $200 of compute and up to 100 sandboxes; check
`app.daytona.com/dashboard/limits` before raising concurrency.

### Files live in Postgres, the sandbox is compute

The sandbox is the **execution** surface: shell commands, builds, the dev
server and the agent all run inside it. It is not the place a user's files
live. Source files are mirrored into `code_workspace_files` in Postgres and
that mirror is the source of truth for the file browser and the editor.

The split matters when the provider is down. Replit works the same way: the
files belong to the workspace, and the runtime is attached to them.

- The file browser and editor read from the mirror, so they keep working when
  the sandbox is unreachable, at capacity or has lost its credentials.
- A save writes the mirror first and then the sandbox. If the sandbox is
  down the edit stays *pending* and is pushed into the working tree the next
  time the sandbox is reachable. A mirror of a stale sandbox tree never
  overwrites a pending edit.
- The mirror is refreshed after every agent turn, every shell command, every
  save, and before the sandbox is destroyed.
- `GET /api/code/status` reports `sandboxHealth.state`: `ok`,
  `not_configured`, `auth_rejected`, `unreachable` or `at_capacity`.

The mirror table ships in migration `0116` and gains its `kind` column in
`0119`. Run `npm run db:migrate` before deploying a build that depends on it.

## 6. Cloudflare Sandbox bridge (fallback)

Rocko runs shell commands, RockBot work and Rocko Code in the Cloudflare
Sandbox. The hosted Node API talks to the official bridge HTTP API, so the
bridge Worker lives in Cloudflare and Rocko only needs its URL and key.

Cloudflare Containers, which back the Sandbox, require the **Workers Paid
plan**. On a Free account the Worker uploads but sandbox starts fail with
`pool error: Failed to start container` and the Containers API returns
`Deploying containers requires the Workers Paid plan`. Upgrade at
<https://dash.cloudflare.com/?to=/:account/workers/plans> before deploying.

- **Source:** `workers/sandbox-bridge/`
- **Config:** `workers/sandbox-bridge/wrangler.toml`
- **SDK/image:** `@cloudflare/sandbox` 0.12.14 and
  `docker.io/cloudflare/sandbox:0.12.14`
- **Health:** `https://rocko-sandbox-bridge.<account-subdomain>.workers.dev/health`

The config uses Cloudflare's prebuilt container image, so `wrangler deploy`
does not need Docker. The official bridge `Dockerfile` in the same directory
adds a non-root `sandbox` user plus Python and ripgrep; build it yourself and
change `image` to `"./Dockerfile"` when you need those.

```sh
npm --prefix workers/sandbox-bridge install
openssl rand -hex 32 > /tmp/sandbox-key

CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
  npx wrangler secret put SANDBOX_API_KEY --config workers/sandbox-bridge/wrangler.toml \
  < /tmp/sandbox-key

CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run sandbox:deploy
curl https://rocko-sandbox-bridge.<account-subdomain>.workers.dev/health
```

Then set on the API service:

- `SANDBOX_API_URL` — the bridge Worker URL
- `SANDBOX_API_KEY` — the same secret value

Named preview tunnels also need `CLOUDFLARE_API_TOKEN` (Cloudflare Tunnel
Write plus the zone's DNS Write), `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_ZONE_ID` as secrets on the bridge Worker. Without them the bridge
falls back to ephemeral `*.trycloudflare.com` tunnels.

Do not deploy the bridge from the "Deploy to Cloudflare" template repository
with its default settings. That repository keeps the Worker in `worker/`
while the build's root directory is the repo root, so `npx wrangler deploy`
runs where there is no Wrangler config and fails with
`Could not detect a directory containing static files`. Either set the build's
root directory to `worker` in the Worker's Settings → Build, or use this
repository's `npm run sandbox:deploy`.

## 7. Release checklist

1. `npm run check && npm test` pass locally.
2. Take a Neon snapshot/branch, set `DATABASE_URL_PROD` to the direct URL, and
   apply new migrations before deploying the API. Verify `0074`, `0075`,
   `0076`, `0090`, `0091` and `0098` are recorded and that live communities
   have a non-null `launched_at`.
3. Merge to `main`: Render redeploys the API, Cloudflare builds the app,
   WaitBase, auth, custom-domain tenant and site tenant from Git. The GitHub
   Action remains as a separate app deploy path, so use one path per project.
   `deploy-mcp.yml` deploys the MCP Worker when its paths change.
4. Smoke-test `https://waitimo.com/api/health`, a public `/w/:slug` page,
   sign-in, `https://mcp.waitimo.com/.well-known/oauth-protected-resource`,
   and `https://devbase.waitimo.com`.
5. On a connected customer domain: `/` renders the page, `/auth/login` returns
   the tenant 404 (no app UI), and `/api/auth/v2/me` returns 404.
