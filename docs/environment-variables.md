# Waitimo environment variables

This is the operational checklist for a working Waitimo deployment. The
canonical copy-paste file is [`.env.example`](../.env.example); this page says
what is required, what is optional, and where each variable belongs.

## Minimum to boot and serve

- [ ] `DATABASE_URL` — Required: Yes — Pooled Neon Postgres connection string.
- [ ] `SESSION_SECRET` — Required: Yes — Signs session cookies and tracked links. Use a long random value.
- [ ] `ENCRYPTION_KEY` — Required: Yes — Encrypts sensitive values at rest. Changing it invalidates stored secrets.
- [ ] `PUBLIC_URL` — Required: Yes — Canonical public origin used in emails and links, e.g. `https://waitimo.com`.
- [ ] `NODE_ENV` — Required: Yes — `production` on the API service, `development` locally.
- [ ] `PORT` — Required: No — Defaults to `5000`.
- [ ] `TRUST_PROXY` — Required: No — Defaults to `1` behind Render/Cloudflare.
- [ ] `SERVE_STATIC` — Required: No — Set on Render when the API also serves the built SPA.

## Database migrations and maintenance

- [ ] `DATABASE_URL_PROD` — Required: For production migrations — Direct (non-pooled) Neon URL used by `npm run db:migrate:prod` and `db:push:prod`.
- [ ] `V2_BACKFILL_DATABASE_URL` — Required: Optional — One-off legacy member backfills.
- [ ] `ALLOW_REMOTE_BACKFILL` — Required: Optional — Explicit opt-in for destructive remote backfills.
- [ ] `ALLOW_RUNTIME_SCHEMA_GUARDS` — Required: Optional — Emergency runtime schema repair only.
- [ ] `SKIP_SCHEMA_CHECK` — Required: Optional — Bypass the boot-time schema version check (diagnostics only).

## Auth and sessions

- [ ] `ADMIN_EMAIL`, `ADMIN_PASSWORD` — Optional — Platform-admin credential of record. On boot the singleton admin row is created or synced to these values (password min 12 chars; a different provisioned email is never overwritten). Sign-in still requires the emailed staff code. The globe button on `/browser` opens the admin gate.
- [ ] `GOOGLE_CLIENT_ID` — Required: Optional — Enables Google sign-in when paired with the secret.
- [ ] `GOOGLE_CLIENT_SECRET` — Required: Optional — Google OAuth client secret.
- [ ] `AUTH_PUBLIC_URL` — Required: Optional — Dedicated auth origin, e.g. `https://auth.waitimo.com`.
- [ ] `SESSION_COOKIE_DOMAIN` — Required: Optional — Share the session cookie across subdomains (`.waitimo.com`); set `off` for host-only.
- [ ] `ALLOW_AUTH` — Required: Optional — Set `disabled` to shut the credential flow. Read by both the API and the Cloudflare Pages middleware; set it on the `waitimo` and `waitimo-auth` projects to close auth at the edge.
- [ ] `ROCKO_LOCAL_USER` — Optional — Single-user no-auth owner (default `on`). The first API request creates/reuses `local@rocko.dev` and attaches it to the session. Set `off` to require sign-in.
- [ ] `ROCKO_LOCAL_USER_EMAIL`, `ROCKO_LOCAL_USER_USERNAME` — Optional — Override the local owner identity (defaults `local@rocko.dev` / `local`).
- [ ] `AUTH_ACCESS_REASON` — Required: Optional — Message shown on `/auth/unavailable` while auth is disabled.
- [ ] `APP_ORIGINS` — Required: Optional — Extra origins allowed to call product auth. `haroak.com` is always trusted, and on Replit every domain in `REPLIT_DOMAINS` (the deployment URL and linked custom domains) is trusted automatically.

## Email (Resend)

Current sender identities: system mail `noreply@systems.waitimo.com`, team
invites `invites@waitimo.com`, and project mail `<project-slug>@waitimo.site`.

- [ ] `RESEND_API_KEY` — Required: Yes for email — Without it, transactional email is disabled.
- [ ] `RESEND_FROM_EMAIL` — Required: Recommended — Fallback sender. Default: `noreply@systems.waitimo.com`.
- [ ] `RESEND_FROM_NAME` — Required: Recommended — Fallback sender name. Default: `Waitimo`.
- [ ] `RESEND_INVITE_EMAIL` — Required: Optional — Verified sender for team invites. Set to `invites@waitimo.com`; falls back to the system sender when unset.
- [ ] `RESEND_INVITE_NAME` — Required: Optional — Invite sender name. Recommended: `Waitimo Team`; falls back to the system name.
- [ ] `SYSTEM_FROM_EMAIL` — Required: Optional — Auth, security, billing and team mail. Default: `noreply@systems.waitimo.com`.
- [ ] `SYSTEM_FROM_NAME` — Required: Optional — System sender name. Default: `Waitimo`.
- [ ] `WAITLISTS_MAIL_DOMAIN` — Required: Optional — Domain for per-workspace senders. Default: `waitimo.site` (address: `<project-slug>@waitimo.site`).
- [ ] `WAITLIST_FROM_EMAIL` — Required: Optional — Fallback project-mail sender. Default: `noreply@waitimo.site`.
- [ ] `WAITLIST_FROM_NAME` — Required: Optional — Fallback project-mail name. Default: `Waitimo`.
- [ ] `WAITLIST_FROM_SLUG` — Required: Optional — Local part fallback. Default: `noreply`.
- [ ] `PROJECT_MAIL_REPLY_TO` — Required: Optional — Reply-to for project mail. Falls back to `CONTACT_EMAIL`, then `hello@waitimo.com`.
- [ ] `CONTACT_EMAIL` — Required: Optional — Public support address shown on the site. Default: `hello@waitimo.com`.
- [ ] `WAITIMO_EMAIL_LOGO_URL` — Required: Optional — Override the embedded email mark. Default: inline `email-mark.png`, remote fallback `https://waitimo.com/email-mark.png`.
- [ ] `RESEND_PRODUCT_UPDATES_SEGMENT_ID` — Required: Optional — Resend segment for product-update preferences.
- [ ] `RESEND_WB_DAILY_SEGMENT_ID` — Required: Optional — Resend segment for daily WaitBase signups.
- [ ] `RESEND_WB_WEEKLY_SEGMENT_ID` — Required: Optional — Resend segment for weekly WaitBase signups.
- [ ] `SECURE_EMAIL` — Required: Optional — Email hardening switch used by local scripts.

Resend domains must be verified, and DMARC must be set for `waitimo.com` and
the project-mail domain (`WAITIMO_DMARC` documents the expected record).

## Object storage (Neon Object Storage / S3)

- [ ] `AWS_ENDPOINT_URL_S3` — Required: Yes for uploads — Neon branch storage endpoint.
- [ ] `AWS_REGION` — Required: Yes for uploads — Storage region.
- [ ] `AWS_ACCESS_KEY_ID` — Required: Yes for uploads — Storage credential.
- [ ] `AWS_SECRET_ACCESS_KEY` — Required: Yes for uploads — Storage credential.
- [ ] `NEON_STORAGE_BUCKET` — Required: Yes for uploads — Bucket name, usually `uploads`.
- [ ] `AWS_ENDPOINT_URL_S3_PROD` — Optional — Production endpoint override; used when `NODE_ENV=production`, then falls back to `AWS_ENDPOINT_URL_S3`.
- [ ] `AWS_REGION_PROD` — Optional — Production region override; falls back to `AWS_REGION`.
- [ ] `AWS_ACCESS_KEY_ID_PROD` — Optional — Production storage key; falls back to `AWS_ACCESS_KEY_ID`.
- [ ] `AWS_SECRET_ACCESS_KEY_PROD` — Optional — Production storage secret; falls back to `AWS_SECRET_ACCESS_KEY`.
- [ ] `NEON_STORAGE_BUCKET_PROD` — Optional — Production bucket override; falls back to `NEON_STORAGE_BUCKET`.

## Stripe billing

- [ ] `STRIPE_SECRET_KEY` — Required: Yes for billing — Server-side Stripe key.
- [ ] `STRIPE_WEBHOOK_SECRET` — Required: Yes for billing — Production webhook signing secret.
- [ ] `STRIPE_WEBHOOK_SECRET_DEV` — Required: For local webhooks — Development webhook signing secret, used when `NODE_ENV=development`.
- [ ] `STRIPE_PRICE_BASIC` — Required: Yes for Basic — Monthly USD price id for `pro`.
- [ ] `STRIPE_PRICE_BUSINESS` — Required: Yes for Business — Monthly USD price id for `team`.
- [ ] `STRIPE_PRICE_<PLAN>_<CUR>` — Required: Optional — Per-currency prices, e.g. `STRIPE_PRICE_BASIC_GBP` or `STRIPE_PRICE_BUSINESS_EUR`.

## Cloudflare Pages and custom domains

Set these on the API service and on the Cloudflare Pages build environment as
noted.

- [ ] `CLOUDFLARE_API_TOKEN` — Required: Yes for custom domains — Needs Pages:Edit. Do not use this for AI or the Cloudflare Sandbox; the sandbox has its own account token.
- [ ] `CLOUDFLARE_ACCOUNT_ID` — Required: Yes for Cloudflare features — Account id that owns Pages and custom domains. Do not use this for AI or the Cloudflare Sandbox; the sandbox has its own account id.
- [ ] `CLOUDFLARE_PAGES_PROJECT` — Required: Legacy — App Pages project used by the migration script.
- [ ] `CLOUDFLARE_APP_PAGES_PROJECT` — Required: Optional — App project name.
- [ ] `CLOUDFLARE_TENANT_PAGES_PROJECT` — Required: Yes — Project that serves customer custom domains.
- [ ] `CLOUDFLARE_SITE_PAGES_PROJECT` — Required: Yes — Project that serves free workspace sites.
- [ ] `CUSTOM_DOMAIN_CNAME_TARGET` — Required: Yes — CNAME target for customer domains.
- [ ] `WORKSPACE_SITE_DOMAIN` — Required: Yes — Free site domain, e.g. `waitimo.site`.
- [ ] `WORKSPACE_SITE_CNAME_TARGET` — Required: Yes — CNAME target for workspace sites.
- [ ] `PLATFORM_DOMAIN_OWNER_EMAILS` — Required: Optional — Emails allowed to claim Waitimo-owned subdomains.

On Cloudflare Pages builds:

- [ ] `API_ORIGIN` — Required: Yes — Render API origin; `/api/*` is proxied there.
- [ ] `CANONICAL_ORIGIN` — Required: Yes — Canonical site origin for redirects.
- [ ] `PAGES_ROLE` — Required: Yes — `app` or `tenant`.
- [ ] `PAGES_DEV_HOST` — Required: Optional — Serves a specific pages.dev preview host.
- [ ] `PAGES_DEV_REDIRECT` — Required: Optional — Set `off` to serve pages.dev previews instead of 404.

## Liquid AI

Liquid AI powers Arc Triage, Arc Create and Rocko on `/chat`. Create a key in
Liquid Console and give the API service `LIQUID_API_KEY`; the key is separate
from the Cloudflare credentials used for Pages and custom domains.

- [ ] `LIQUID_API_KEY` — Required: Yes for AI — Liquid API key used by chat and decisions.
- [ ] `LIQUID_BASE_URL` — Required: Optional — Liquid API origin; defaults to `https://api.liquid.ai`.
- [ ] `LIQUID_CLASSIFIER_MODEL` — Required: Optional — Arc Triage classifier; defaults to `lfm3-1.7b`. `CLEF_FLASH_MODEL` is accepted as a legacy alias.
- [ ] `LIQUID_WRITER_MODEL` — Required: Optional — Arc Triage writer; defaults to `lfm3-1.7b`. `GLM_FLASH_MODEL` is accepted as a legacy alias.
- [ ] `ARC_CREATE_MODEL` — Required: Optional — Arc Create model; defaults to `lfm3-1.7b`.
- [ ] `AUTO_LIST_MODEL` — Required: Optional — Legacy fallback for `ARC_CREATE_MODEL`.
- [ ] `ARC_CREATE_DEBUG` — Required: Optional — Logs Arc Create model and validation failures.

## Rocko chat (v16 task runtime)

The `/chat` assistant runs v16 by default. A work turn first plans 1–8
user-meaningful tasks, executes each task as ordered steps with native
reasoning, speaks short commentary between tasks, and then makes one separate
tools-off call for the final answer. DeepSeek V4.1 Flash is the primary model
and Mistral Medium 3.5 is the fallback. The client renders the v16 event log;
it does not parse text or infer task boundaries. `/chat/legacy` keeps the old
client UI hidden.

v15 and older pipelines remain server-selectable rollbacks only. v1 and v2 are
eval-only unless legacy access is explicitly enabled.

- [ ] `ROCKO_PIPELINE` — Required: Optional — Chat pipeline. `rockbot` is the default: the RockBot event-rendered agent harness (Liquid decision model, DeepSeek V4.1 Flash worker through the Mistral endpoint, Composio connectors, separate final answer). Set `v16` for the previous task runtime, `v15` for the previous lean loop, `v14.5` or `v14` for older loops, `v13` for the lean rollback, `v12` for the plan-driven engine, `v11` for the older single-loop engine, `v9` for the Python harness rollback (host must have `python3`), `v8.5` for the tool-native conversation rollback, `v8` for the conversation rollback, `v7.5` for the skill-based rollback, `v6`, `v4` or `v3` for older paths. `v1` and `v2` only work when `ROCKO_ALLOW_LEGACY=1`. `v5` is retired and maps to `v6`.
- [ ] `ROCKBOT_ROUTER_MODEL` — Optional — Planning model used for the quality fallback. Defaults to the worker model (DeepSeek V4.1 Flash through Mistral). Use a chat-capable model here; `d1.2-ultra` is a system-one decision model, not a chat planner.
- [ ] `ROCKBOT_ROUTER_FAST_MODEL` — Optional — Fast chat model tried first with reasoning disabled. Invalid plans retry on `ROCKBOT_ROUTER_MODEL`; when unset, the first attempt uses the router model with reasoning off.
- [ ] `ROCKBOT_DECISION_TIMEOUT_MS` — Optional — Deadline for the Liquid decision model when a turn is ambiguous; defaults to `900`. Clear-cut local lane decisions do not wait. If the decision is unavailable, ambiguous turns fall back to the agentic lane so tools and conversation context are never silently dropped.
- [ ] `ROCKBOT_WORKER_MODEL` — Optional — Worker model; defaults to `deepseek-v4-1-flash-1017` through the Mistral endpoint.
- [ ] `ROCKBOT_FALLBACK_MODEL` — Optional — Fallback worker; defaults to `mistral-medium-3-5`.
- [ ] `ROCKBOT_VERIFY` — Optional — Run the final verifier for writes and delivered files (default `1`). Read-only turns skip it. The verifier runs in parallel with the final answer so the answer is not blocked.
- [ ] `ROCKBOT_STREAM_OPENING`, `ROCKBOT_PARALLEL_PREFLIGHT`, `ROCKBOT_LIVE_WORKER_TRACE`, `ROCKBOT_TOOL_PREVIEW`, `ROCKBOT_PARALLEL_FINAL` — Optional — Kill switches for the RockBot latency path (stream planner opening, plan before setup finishes, stream worker trace, early tool previews, and parallel verification/delivery). Defaults are `1`; set to `0` to restore the previous behavior for that step.
- [ ] `ROCKBOT_IMAGE_VISION` — Optional — Read image attachments with the worker model and expose `view_image` (default `1`). Images are loaded from object storage, compressed and sent as data URLs, never as app URLs.
- [ ] `ROCKBOT_IMAGE_CACHE_TTL_MS` — Optional — Image-note cache lifetime (default `1800000`).
- [ ] `ROCKBOT_IMAGE_READ_TIMEOUT_MS` — Optional — Image-read timeout (default `10000`).
- [ ] `ROCKBOT_MAX_PARALLEL` — Optional — Independent read-only tasks to run at once (default `3`, max `4`). Writes and shell work stay serialized.
- [ ] `ROCKBOT_WORKER_REASONING`, `ROCKBOT_WORKER_REASONING_EASY` — Optional — Worker reasoning effort (default `high`) and the effort for easy/read-only lookups (default `low`).
- [ ] `ROCKBOT_MAX_STEPS`, `ROCKBOT_MAX_WALL_MS`, `ROCKBOT_MAX_REPLANS` — Optional — Turn budgets.
- [ ] `DAYTONA_API_KEY` — Primary — Daytona project API key. When set, Daytona is the default sandbox, Rocko Code runtime and Rocko Computer Linux desktop. Get it at https://app.daytona.com (API Keys).
- [ ] `DAYTONA_TARGET`, `DAYTONA_API_URL` — Optional — Daytona region and API endpoint. Leave `DAYTONA_TARGET` unset to use the organization's default region; set it to a concrete region ID from `daytona region list` only (geo groups like `eu`/`us` are not create-capable region IDs). API endpoint defaults to `https://api.daytona.com`.
- [ ] `ROCKO_SANDBOX_PROVIDER`, `ROCKO_CODE_RUNTIME`, `ROCKO_COMPUTER_PROVIDER` — Optional — Force `daytona` (default), `cloudflare`, or `local` (code runtime only). Auto-detected when unset.
- [ ] `ROCKO_CODE_MAX_WORKSPACES` — Optional — Per-user cap on Rocko Code workspaces (default `6`).
- [ ] `ROCKO_CODE_IDLE_TIMEOUT_MS`, `ROCKO_CODE_SANDBOX_TIMEOUT_MS` — Optional — Idle pause (default 30 minutes) and sandbox lifetime (default 55 minutes) for repository workspaces.
- [ ] `ROCKO_DAYTONA_CPU`, `ROCKO_DAYTONA_MEMORY`, `ROCKO_DAYTONA_DISK`, `ROCKO_DAYTONA_IDLE_SECONDS`, `ROCKO_DAYTONA_NODE_VERSION` — Optional — Daytona sandbox size, idle pause and Node version installed into new sandboxes (defaults `2` cores, `4` GiB, `10` GiB, `900` seconds, `24.10.0`).
- [ ] `SANDBOX_API_URL` — Cloudflare Sandbox fallback — URL of the sandbox bridge Worker deployed in the dedicated sandbox Cloudflare account (for example `https://cloudflare-sandbox-bridge.<sandbox-subdomain>.workers.dev`). Do not point this at the Rocko Pages/DNS account.
- [ ] `SANDBOX_API_KEY` — Cloudflare Sandbox fallback — Bridge bearer secret generated when the sandbox bridge Worker is deployed. This is a sandbox-only key, not a Cloudflare account API token; Rocko never reuses `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID` for sandbox traffic.
- [ ] `ROCKO_SANDBOX_CLOUDFLARE_ACCOUNT_ID`, `ROCKO_SANDBOX_CLOUDFLARE_API_TOKEN` — Optional — Sandbox-account account id and token used only to resolve the bridge Worker's `workers.dev` subdomain when `SANDBOX_API_URL` is unset. Keep these scoped to the sandbox account.
- [ ] `ROCKO_SANDBOX_CLOUDFLARE_WORKER`, `ROCKO_SANDBOX_CLOUDFLARE_SUBDOMAIN` — Optional — Bridge Worker name (default `rocko-sandbox`) and its `workers.dev` subdomain when it is not discovered from the account token.
- [ ] `ROCKO_SANDBOX_CLOUDFLARE_TIMEOUT_MS`, `ROCKO_SANDBOX_CLOUDFLARE_IDLE_TIMEOUT_MS` — Optional — Command ceiling (default 15 minutes) and idle window (default 15 minutes) for sandbox sessions.
- [ ] `ROCKO_SANDBOX_CLOUDFLARE_TUNNEL` — Optional — `named` (default) or `quick`. Named tunnels need `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_ZONE_ID` as secrets on the bridge Worker in the sandbox account.
- [ ] `ROCKO_COMPUTER_ENABLED` — Optional — Enables the Rocko Computer tool and live preview (default `1`). Uses Daytona (`DAYTONA_API_KEY`). Set to `0` to disable.
- [ ] `ROCKO_COMPUTER_BROWSER` — Optional — `chrome` (default) or `chromium`. Firefox is never used.
- [ ] `ROCKO_COMPUTER_CLEAN_DESKTOP` — Optional — Hide the XFCE panel, dock and desktop icons so only Chrome is visible (default `1`). The same-origin preview proxy means browsers never need to reach the sandbox host directly.
- [ ] `ROCKO_COMPUTER_RESOLUTION`, `ROCKO_COMPUTER_DPI` — Optional — Desktop display size (default `1024x640`, DPI `96`; the Daytona desktop maps this to 1024x768, 1280x720 or 1920x1080). A smaller desktop keeps the live preview and screenshots responsive.
- [ ] `ROCKO_COMPUTER_TIMEOUT_MS`, `ROCKO_COMPUTER_IDLE_TIMEOUT_MS` — Optional — Sandbox lifetime (default 15 minutes) and idle pause (default 3 minutes).
- [ ] `ROCKO_COMPUTER_MAX_STEPS`, `ROCKO_COMPUTER_MAX_WALL_MS` — Optional — Computer operator budgets (default 30 steps, 8 minutes).
- [ ] `ROCKO_COMPUTER_MAX_SESSIONS`, `ROCKO_COMPUTER_ALLOW_GUESTS` — Optional — One active computer per owner by default; guests are disabled by default.
- [ ] `ROCKBOT_COMPUTER_MODEL`, `ROCKBOT_COMPUTER_PROVIDER` — Optional — Vision-capable operator model; defaults to the Rockbot worker endpoint.
- [ ] `ROCKBOT_COMPUTER_REASONING`, `ROCKBOT_COMPUTER_STEP_REASONING`, `ROCKBOT_COMPUTER_RECOVERY_REASONING` — Optional — Hybrid reasoning levels (defaults `low`, `none`, `low`). Lower levels reduce per-step latency; raise them for harder visual tasks. Unsupported levels fall back to `high`/`none` automatically.
- [ ] `ROCKO_COMPUTER_TOKEN_SECRET` — Optional — Signs the short-lived same-origin VNC WebSocket ticket. Falls back to `SESSION_SECRET`.
- [ ] `ROCKO_BROWSER_ENABLED` — Optional — Enables Rocko Browser (default `1`). Uses Daytona (`DAYTONA_API_KEY`).
- [ ] `ROCKO_BROWSER_OS` — Optional — `linux` (default) runs Chrome on the Daytona Linux desktop in Frankfurt; `macos` uses a dedicated macOS VM instead.
- [ ] `ROCKO_BROWSER_LINUX_REGION`, `ROCKO_BROWSER_CPU`, `ROCKO_BROWSER_MEMORY` — Optional — Full Daytona region ID for the Linux desktop (default `eu-central-fra-1`, Frankfurt), cores and GiB. Unset CPU/memory use the Daytona plan's per-sandbox maximums (read with `read:limits`), so the stream gets as much headroom as the plan allows.
- [ ] `ROCKO_BROWSER_MACOS_IMAGE`, `ROCKO_BROWSER_MACOS_REGION`, `ROCKO_BROWSER_MACOS_RESERVATION` — Optional — macOS image (default `base-macos`), full region ID (e.g. `eu-central-fra-1`) and Mac reservation (`new` or a reservation id). Leave the reservation unset to use an existing reservation only. Run `npm run browser:image` once to build and register `rocko-browser-macos` (Chrome preinstalled + quiet-session defaults), then set `ROCKO_BROWSER_MACOS_IMAGE=rocko-browser-macos` for near-instant starts.
- [ ] `ROCKO_BROWSER_LINUX_FALLBACK` — Optional — Fall back to a Linux desktop when no Mac is available (default `1`).
- [ ] `ROCKO_BROWSER_RESOLUTION`, `ROCKO_BROWSER_IDLE_TIMEOUT_MS`, `ROCKO_BROWSER_HOME_URL` — Optional — Linux desktop size (default `1920x1080`; snapped to 1024×768, 1280×720 or 1920×1080), idle wipe window (default 30 minutes) and Chrome's start page. macOS desktops run at a fixed 1280×800.
- Rocko Browser sessions are ephemeral by design: every start creates a fresh sandbox for that account and stopping deletes it, wiping the Chrome profile, cookies and any Google sign-in.
- [ ] `ROCKO_ALLOW_LEGACY` — Required: Optional — Set to `1` to allow `ROCKO_PIPELINE=v1` or `v2`. Keep off in production.
- [ ] `MISTRAL_API_KEY` — Required: Yes for v16 — Powers DeepSeek V4.1 Flash and the Mistral fallback through Mistral’s OpenAI-compatible API. Decisions use `LIQUID_API_KEY` only in older pipelines.
- [ ] `MISTRAL_BASE_URL` — Required: Optional — Mistral origin for the OpenAI-compatible chat endpoint; defaults to `https://api.eu.mistral.ai`, the EU regional endpoint. Inference runs on EU infrastructure at 1.1x list price; set `https://api.mistral.ai` for the global endpoint.
- [ ] `ROCKO_V16_MODEL` — Required: Optional — Primary v16 model; defaults to `deepseek-v4-1-flash-1017`. Pin the model ID; do not use `latest` aliases.
- [ ] `ROCKO_V16_FALLBACK_MODEL` — Required: Optional — Fallback when the primary model fails before any content or tool call; defaults to `mistral-medium-3-5`.
- [ ] `ROCKO_V16_REASONING` — Required: Optional — `auto` (default), `none`, `low`, `high` or `max`. DeepSeek does not accept `medium`; it maps to `high`.
- [ ] `ROCKO_V16_DIRECT_REASONING` — Required: Optional — Direct-answer reasoning effort; defaults to `none`.
- [ ] `ROCKO_V16_PLAN_REASONING` — Required: Optional — Task-plan reasoning effort; defaults to `low`.
- [ ] `ROCKO_V16_WORK_REASONING` — Required: Optional — Work-round reasoning effort; defaults to `high`.
- [ ] `ROCKO_V16_ANSWER_REASONING` — Required: Optional — Final-answer reasoning effort; defaults to `low`.
- [ ] `ROCKO_V16_DEEP_REASONING` — Required: Optional — Deep research reasoning effort; defaults to `max`.
- [ ] `ROCKO_V16_ROUTE_TIMEOUT_MS` — Required: Optional — Whole-turn deadline; defaults to `600000`, accepts `30000`-`900000`.
- [ ] `ROCKO_V16_MAX_OUTPUT_TOKENS` — Required: Optional — Final-answer ceiling; defaults to `16000`.
- [ ] `ROCKO_V16_DIRECT_MAX_TOKENS` — Required: Optional — Direct-answer ceiling; defaults to `8000`.
- [ ] `ROCKO_V16_HISTORY_CHARS` — Required: Optional — Prior-turn history budget in characters; defaults to `24000`.
- [ ] `ROCKO_V16_TOOL_SHORTLIST` — Required: Optional — Capability schemas exposed per task; defaults to `16`.
- [ ] `ROCKO_V16_TOOL_BUDGET` — Required: Optional — Capability calls per turn; defaults to `24`.
- [ ] `ROCKO_V16_TASK_MAX_TASKS` — Required: Optional — Planned tasks per turn; defaults to `8`.
- [ ] `ROCKO_V16_TASK_MAX_STEPS` — Required: Optional — Steps per task; defaults to `12`.
- [ ] `ROCKO_V16_TASK_MAX_ROUNDS` — Required: Optional — Model rounds per task; defaults to `8`.
- [ ] `ROCKO_V16_TASK_NUDGES` — Required: Optional — Recovery nudges per task before it closes as an error; defaults to `2`.
- [ ] `ROCKO_V16_COMMENTARY_MAX_CHARS` — Required: Optional — Commentary cap per block; defaults to `600`.
- [ ] `ROCKO_V16_TASK_ADD` — Required: Optional — Allow the model to add a discovered task; defaults to `1`.
- [ ] `ROCKO_V16_TEMPERATURE_WORK` — Required: Optional — Work-round temperature; defaults to `0.2`.
- [ ] `ROCKO_V16_TEMPERATURE_ANSWER` — Required: Optional — Final-answer temperature; defaults to `0.6`.
- [ ] `ROCKO_V16_DEBUG` — Required: Optional — Verbose v16 logs; defaults to `0`.
- [ ] `ROCKO_V15_MODEL` — Required: Optional — v15 executor model; defaults to `mistral-small-2603` (Mistral Small 4).
- [ ] `ROCKO_V15_FALLBACK_MODEL` — Required: Optional — Last-resort writer when the executor produces no answer; defaults to `liquid/lfm2.5-24b-a2b`.
- [ ] `ROCKO_V15_ROUTE_TIMEOUT_MS` — Required: Optional — v15 whole-turn deadline; defaults to `600000`, accepts `30000`-`900000`.
- [ ] `ROCKO_V15_HISTORY_CHARS` — Required: Optional — Prior-turn history budget in characters; defaults to `10000`, accepts `1000`-`32000`.
- [ ] `ROCKO_V15_MAX_ROUNDS` — Required: Optional — Maximum executor tool rounds; defaults to `8`, accepts `2`-`20`.
- [ ] `ROCKO_V15_SEARCH_BUDGET` — Required: Optional — Web searches per turn; defaults to `6`, accepts `1`-`10`.
- [ ] `ROCKO_V15_PAGE_BUDGET` — Required: Optional — Page reads per turn; defaults to `6`, accepts `1`-`12`.
- [ ] `ROCKO_V15_TOOL_BUDGET` — Required: Optional — Sandbox and MCP calls per turn; defaults to `24`, accepts `1`-`40`.
- [ ] `ROCKO_V15_DIRECT_MAX_TOKENS` — Required: Optional — Direct-answer ceiling; defaults to `4000`, accepts `512`-`8192`.
- [ ] `ROCKO_V15_ANSWER_MAX_TOKENS` — Required: Optional — Work-answer ceiling; defaults to `8000`, accepts `512`-`8192`.
- [ ] `ROCKO_V15_TEMPERATURE` — Required: Optional — Executor temperature; defaults to `0.3`, accepts `0`-`1`.
- [ ] `ROCKO_V15_REASONING` — Required: Optional — `none` (default) or `high`.
- [ ] `ROCKO_V15_SHOW_REASONING` — Required: Optional — Set to `1` to stream provider reasoning deltas into the trace. Off by default.
- [ ] `ROCKO_V15_DECISIONS` — Required: Optional — Liquid decisions on ambiguous or connector turns; defaults to `1`.
- [ ] `ROCKO_V15_PREFLIGHT` — Required: Optional — Batched Liquid preflight; defaults to `1`.
- [ ] `ROCKO_V15_DECISION_TIMEOUT_MS` — Required: Optional — Route deadline; defaults to `900`, accepts `250`-`4000`.
- [ ] `ROCKO_V15_PREFLIGHT_TIMEOUT_MS` — Required: Optional — Preflight deadline; defaults to `900`, accepts `300`-`4000`.
- [ ] `ROCKO_V15_TOOL_GATING` — Required: Optional — Expose only the tool schemas the turn can use; defaults to `1`.
- [ ] `ROCKO_V15_MCP_SELECT_TIMEOUT_MS` — Required: Optional — MCP server routing deadline; defaults to `900`, accepts `400`-`4000`.
- [ ] `ROCKO_V15_SLIDES` — Required: Optional — Deterministic slides artifact workflow (MagicSlides generation, Google Slides import or in-chat preview); defaults to `1`.
- [ ] `ROCKO_V15_DEBUG` — Required: Optional — Set to `1` to log v15 message counts and executor details.
- [ ] `ROCKO_V14_5_MODEL` — Required: Optional — v14.5 executor model; defaults to `mistral-small-2603` (Mistral Small 4).
- [ ] `ROCKO_V14_5_FALLBACK_MODEL` — Required: Optional — Last-resort writer when the executor produces no answer; defaults to `liquid/lfm2.5-24b-a2b`.
- [ ] `ROCKO_V14_5_ROUTE_TIMEOUT_MS` — Required: Optional — v14.5 whole-turn deadline; defaults to `600000`, accepts `30000`-`900000`.
- [ ] `ROCKO_V14_5_HISTORY_CHARS` — Required: Optional — Prior-turn history budget in characters; defaults to `10000`, accepts `1000`-`32000`.
- [ ] `ROCKO_V14_5_MAX_ROUNDS` — Required: Optional — Maximum executor tool rounds; defaults to `8`, accepts `2`-`20`.
- [ ] `ROCKO_V14_5_SEARCH_BUDGET` — Required: Optional — Web searches per turn; defaults to `6`, accepts `1`-`10`.
- [ ] `ROCKO_V14_5_PAGE_BUDGET` — Required: Optional — Page reads per turn; defaults to `6`, accepts `1`-`12`.
- [ ] `ROCKO_V14_5_TOOL_BUDGET` — Required: Optional — Sandbox and MCP calls per turn; defaults to `24`, accepts `1`-`40`.
- [ ] `ROCKO_V14_5_DIRECT_MAX_TOKENS` — Required: Optional — Direct-answer ceiling; defaults to `4000`, accepts `512`-`8192`.
- [ ] `ROCKO_V14_5_ANSWER_MAX_TOKENS` — Required: Optional — Work-answer ceiling; defaults to `8000`, accepts `512`-`8192`.
- [ ] `ROCKO_V14_5_TEMPERATURE` — Required: Optional — Executor temperature; defaults to `0.3`, accepts `0`-`1`.
- [ ] `ROCKO_V14_5_REASONING` — Required: Optional — `none` (default) or `high`.
- [ ] `ROCKO_V14_5_SHOW_REASONING` — Required: Optional — Set to `1` to stream provider reasoning deltas into the trace. Off by default.
- [ ] `ROCKO_V14_5_DECISIONS` — Required: Optional — Liquid decisions on ambiguous or connector turns; defaults to `1`.
- [ ] `ROCKO_V14_5_PREFLIGHT` — Required: Optional — Batched Liquid preflight; defaults to `1`.
- [ ] `ROCKO_V14_5_DECISION_TIMEOUT_MS` — Required: Optional — Route deadline; defaults to `900`, accepts `250`-`4000`.
- [ ] `ROCKO_V14_5_PREFLIGHT_TIMEOUT_MS` — Required: Optional — Preflight deadline; defaults to `900`, accepts `300`-`4000`.
- [ ] `ROCKO_V14_5_BRIEF_TIMEOUT_MS` — Required: Optional — Reserved decision-client budget; defaults to `2000`.
- [ ] `ROCKO_V14_5_TOOL_GATING` — Required: Optional — Expose only the tool schemas the turn can use; defaults to `1`.
- [ ] `ROCKO_V14_5_MCP_SELECT_TIMEOUT_MS` — Required: Optional — MCP server routing deadline; defaults to `900`, accepts `400`-`4000`.
- [ ] `ROCKO_V14_5_SLIDES` — Required: Optional — Deterministic slides artifact workflow (MagicSlides generation, Google Slides import or in-chat preview); defaults to `1`.
- [ ] `ROCKO_V14_5_DEBUG` — Required: Optional — Set to `1` to log v14.5 message counts and executor details.
- [ ] `ROCKO_V14_MODEL` — Required: Optional — v14 executor model; defaults to `mistral-small-2603` (Mistral Small 4).
- [ ] `ROCKO_V14_FALLBACK_MODEL` — Required: Optional — Last-resort writer when the executor produces no answer; defaults to `liquid/lfm2.5-24b-a2b`.
- [ ] `ROCKO_V14_BRIEF_MODEL` — Required: Optional — Mistral helper that extracts the opening note, task ledger and search queries; defaults to `mistral/mistral-small-2603`. Typed decisions stay on Liquid d1.2.
- [ ] `ROCKO_V14_ROUTE_TIMEOUT_MS` — Required: Optional — v14 whole-turn deadline; defaults to `600000`, accepts `30000`-`900000`.
- [ ] `ROCKO_V14_HISTORY_CHARS` — Required: Optional — Prior-turn history budget in characters; defaults to `10000`, accepts `1000`-`32000`.
- [ ] `ROCKO_V14_MAX_ROUNDS` — Required: Optional — Maximum executor tool rounds; defaults to `8`, accepts `2`-`20`.
- [ ] `ROCKO_V14_SEARCH_BUDGET` — Required: Optional — Web searches per turn; defaults to `5`, accepts `1`-`10`.
- [ ] `ROCKO_V14_PAGE_BUDGET` — Required: Optional — Page reads per turn; defaults to `5`, accepts `1`-`12`.
- [ ] `ROCKO_V14_TOOL_BUDGET` — Required: Optional — Sandbox and MCP calls per turn; defaults to `20`, accepts `1`-`40`.
- [ ] `ROCKO_V14_DIRECT_MAX_TOKENS` — Required: Optional — Direct-answer ceiling; defaults to `4000`, accepts `512`-`8192`.
- [ ] `ROCKO_V14_ANSWER_MAX_TOKENS` — Required: Optional — Work-answer ceiling; defaults to `8000`, accepts `512`-`8192`.
- [ ] `ROCKO_V14_TEMPERATURE` — Required: Optional — Executor temperature; defaults to `0.3`, accepts `0`-`1`.
- [ ] `ROCKO_V14_REASONING` — Required: Optional — `auto` (default), `none` or `high`. Auto spends one reasoning round on complex work, then stays instant.
- [ ] `ROCKO_V14_SHOW_REASONING` — Required: Optional — Set to `1` to stream provider reasoning deltas into the trace. Off by default.
- [ ] `ROCKO_V14_DECISIONS` — Required: Optional — Set to `0` to skip Liquid decisions and use deterministic heuristics only. Defaults to `1`.
- [ ] `ROCKO_V14_DECISION_TIMEOUT_MS` — Required: Optional — Route and planning deadline; defaults to `1500`, accepts `300`-`6000`.
- [ ] `ROCKO_V14_PREFLIGHT_TIMEOUT_MS` — Required: Optional — Batched preflight deadline; defaults to `1800`, accepts `400`-`6000`.
- [ ] `ROCKO_V14_CRITIC` — Required: Optional — Set to `0` to skip the completeness critic. Defaults to `1`.
- [ ] `ROCKO_V14_CRITIC_TIMEOUT_MS` — Required: Optional — Liquid completeness-check deadline; defaults to `1500`, accepts `300`-`8000`.
- [ ] `ROCKO_V14_TOOL_GATING` — Required: Optional — Expose only the tool schemas the plan can use. Defaults to `1`.
- [ ] `ROCKO_V14_PREFETCH` — Required: Optional — Run the decision plan's searches before the executor's first round. Defaults to `1`.
- [ ] `ROCKO_V14_PREFETCH_MAX` — Required: Optional — Planned searches prefetched per turn; defaults to `2`, accepts `1`-`3`.
- [ ] `ROCKO_V14_DEBUG` — Required: Optional — Set to `1` to log v14 message counts and executor details.
- [ ] `ROCKO_WRITER_MODEL` — Required: Optional — v8.5/v8/v7.5 writer model; defaults to `mistral-small-2603` (Mistral Small 4) when Mistral is configured, otherwise `lfm2.5-24b-a2b`. Prefix the value with `mistral/` or `liquid/` to force the provider.
- [ ] `ROCKO_PRICE_INPUT_PER_MTOK` — Required: Optional — Overrides the input price per million tokens used for the cost estimate across all models. By default the estimate uses the built-in per-model table (Mistral Small 4 `$0.165`, GLM 5.3 Flash `$0.165`; list price plus the EU regional upcharge).
- [ ] `ROCKO_PRICE_OUTPUT_PER_MTOK` — Required: Optional — Overrides the output price per million tokens used for the cost estimate across all models. By default the estimate uses the built-in per-model table (Mistral Small 4 `$0.66`, GLM 5.3 Flash `$0.55`).
- [ ] `ROCKO_MODEL` — Required: Optional — Reply model used by the Liquid upstream for the v6 and older pipelines; defaults to `lfm3-1.7b`.
- [ ] `ROCKO_FAST_MODEL` — Required: Optional — Legacy lightweight model override; reserved for small jobs. Defaults to `lfm3-1.7b`.
- [ ] `ROCKO_VISION_MODEL` — Required: Optional — Vision reader used for attached images and image links; defaults to `lfm3-vl-2b`. The vision notes are passed to the writer.
- [ ] `ROCKO_VISION_MODEL_FALLBACK` — Required: Optional — Fallback vision model when the primary vision model is unavailable; defaults to `lfm3-omni-2b`.
- [ ] `ROCKO_DECISION_MODEL` — Required: Optional — Decision model for v7, v6, the v4 arbiter and legacy safety checks; defaults to `d1.2-ultra`.
- [ ] `ROCKO_DECISION_MODEL_FALLBACK` — Required: Optional — Automatic fallback when the primary decision model returns 404/422; defaults to `d1.2`. Timeouts do not trigger a fallback.
- [ ] `ROCKO_V7_PLAN_TIMEOUT_MS` — Required: Optional — v7 Turn Contract deadline; defaults to `1400`, accepts `400`-`6000`. If it misses, the local plan proceeds.
- [ ] `ROCKO_V7_VERIFY_TIMEOUT_MS` — Required: Optional — v7 post-stream verification deadline; defaults to `1500`, accepts `300`-`6000`. If it misses, deterministic checks are shown and the answer is marked unverified.
- [ ] `ROCKO_V7_MAX_TURNS` — Required: Optional — Writer turns for v7; defaults to `1`, accepts 1-3.
- [ ] `ROCKO_V7_MAX_TOKENS` — Required: Optional — v7 writer ceiling; defaults to `6144`, accepts `512`-`8192`.
- [ ] `ROCKO_V7_HISTORY_CHARS` — Required: Optional — v7 conversation budget in characters; defaults to `12000`, accepts `4000`-`48000`.
- [ ] `ROCKO_V7_THINKING` — Required: Optional — `auto` (default), `0` or `1`. Auto keeps reasoning off for normal, explain, transform, message and short non-code/non-research prompts; it stays available for code, research, action and high-effort work.
- [ ] `ROCKO_V7_VERIFY` — Required: Optional — Set to `0` to skip semantic verification; deterministic checks still run. Defaults to `1`.
- [ ] `ROCKO_V7_MAX_CLAIMS` — Required: Optional — Maximum claim-by-claim checks in one verification call; defaults to `8`, accepts 0-24.
- [ ] `ROCKO_V7_SEARCH_WAIT_MS` — Required: Optional — How long v7 waits for first-turn evidence before writing; defaults to `3500`.
- [ ] `ROCKO_V7_SEARCH_TIMEOUT_MS` — Required: Optional — Search API timeout for v7; defaults to `10000`.
- [ ] `ROCKO_V7_PAGE_FETCHES` — Required: Optional — Top search pages read in parallel; defaults to `2`, accepts 0-3.
- [ ] `ROCKO_V7_PAGE_FETCH_WAIT_MS` — Required: Optional — Per-page read cap for v7; defaults to `1800`.
- [ ] `ROCKO_V7_SEARCH_BUDGET` — Required: Optional — Follow-up web-search calls available to the writer's tools; defaults to `1`, accepts 0-3.
- [ ] `ROCKO_V7_FETCH_BUDGET` — Required: Optional — Page reads available to the writer's tools; defaults to `2`, accepts 0-3.
- [ ] `ROCKO_V7_TOOL_ROUNDS` — Required: Optional — Maximum native tool-call rounds in one v7 turn; defaults to `2`, accepts 1-3.
- [ ] `ROCKO_V7_ACTIONS_PER_ROUND` — Required: Optional — Tool calls executed per round in v7; defaults to `3`, accepts 1-6.
- [ ] `ROCKO_V7_MCP_WAIT_MS` — Required: Optional — Maximum wait when connecting MCP servers for a v7 action turn; defaults to `4000`.
- [ ] `ROCKO_V7_REPAIR_MAX_TOKENS` — Required: Optional — Output ceiling for the user-triggered “Fix answer” repair; defaults to `4096`.
- [ ] `ROCKO_V7_ROUTE_TIMEOUT_MS` — Required: Optional — v7 agent deadline; defaults to `120000`, accepts `30000`-`300000`.
- [ ] `ROCKO_V8_ROUTE_TIMEOUT_MS` — Required: Optional — v8 agent deadline; defaults to `90000`, accepts `30000`-`300000`.
- [ ] `ROCKO_V8_PLAN_TIMEOUT_MS` — Required: Optional — d1.2-ultra routing decision deadline for v8; defaults to `900`, accepts `300`-`4000`. If it misses, deterministic routing proceeds.
- [ ] `ROCKO_V8_SEARCH_WAIT_MS` — Required: Optional — How long v8 waits for the speculative search before writing; defaults to `3000`.
- [ ] `ROCKO_V8_SEARCH_TIMEOUT_MS` — Required: Optional — Search API timeout for v8; defaults to `8000`.
- [ ] `ROCKO_V8_PAGE_FETCHES` — Required: Optional — Top search pages v8 reads in parallel; defaults to `2`, accepts 0-3.
- [ ] `ROCKO_V8_PAGE_FETCH_WAIT_MS` — Required: Optional — Per-page read cap for v8; defaults to `1500`.
- [ ] `ROCKO_V8_MAX_NOTES_CHARS` — Required: Optional — Character budget for the numbered evidence notes; defaults to `4000`.
- [ ] `ROCKO_V8_MAX_TOKENS` — Required: Optional — v8 writer ceiling; defaults to `2048`, accepts `256`-`8192`.
- [ ] `ROCKO_V8_FOLLOW_UP_MAX_TOKENS` — Required: Optional — Smaller writer ceiling for short follow-ups on the direct route; defaults to `700`, accepts `256`-`8192`.
- [ ] `ROCKO_V8_HISTORY_CHARS` — Required: Optional — v8 whole-turn conversation budget in characters; defaults to `12000`, accepts `2000`-`48000`.
- [ ] `ROCKO_V8_5_ROUTE_TIMEOUT_MS` — Required: Optional — v8.5 agent deadline; defaults to `90000`, accepts `30000`-`300000`.
- [ ] `ROCKO_V8_5_PLAN_TIMEOUT_MS` — Required: Optional — d1.2-ultra usefulness deadline for v8.5; defaults to `900`, accepts `300`-`4000`. If it misses, the turn proceeds.
- [ ] `ROCKO_V8_5_SEARCH_WAIT_MS` — Required: Optional — How long v8.5 keeps the speculative search warm for the writer's first `web_search` call; defaults to `3000`.
- [ ] `ROCKO_V8_5_SEARCH_TIMEOUT_MS` — Required: Optional — Search API timeout for v8.5; defaults to `8000`.
- [ ] `ROCKO_V8_5_PAGE_FETCHES` — Required: Optional — Top search pages v8.5 reads in parallel after a search; defaults to `2`, accepts 0-3.
- [ ] `ROCKO_V8_5_PAGE_FETCH_WAIT_MS` — Required: Optional — Per-page read cap for v8.5; defaults to `1500`.
- [ ] `ROCKO_V8_5_MAX_NOTES_CHARS` — Required: Optional — Character budget for the numbered notes returned by `web_search`; defaults to `4000`.
- [ ] `ROCKO_V8_5_MAX_TOKENS` — Required: Optional — v8.5 writer ceiling per pass; defaults to `2048`, accepts `256`-`8192`.
- [ ] `ROCKO_V8_5_FOLLOW_UP_MAX_TOKENS` — Required: Optional — Smaller writer ceiling for short follow-ups that need no live evidence; defaults to `700`, accepts `256`-`8192`.
- [ ] `ROCKO_V8_5_HISTORY_CHARS` — Required: Optional — v8.5 whole-turn conversation budget in characters; defaults to `12000`, accepts `2000`-`48000`.
- [ ] `ROCKO_V8_5_MAX_TOOL_ROUNDS` — Required: Optional — Writer rounds that may carry tool calls before the model must answer; defaults to `2`, accepts 0-3. Per-turn budgets stay fixed at two searches and three page reads.
- [ ] `ROCKO_V8_5_REASONING_EFFORT` — Required: Optional — `auto` (default), `none` or `high`. Auto keeps Mistral Small 4 instant and spends reasoning effort `high` only on high-stakes or long multi-part asks.
- [ ] `ROCKO_V10_ROUTE_TIMEOUT_MS` — Required: Optional — v10 agent-loop deadline for the whole turn; defaults to `240000`, accepts `30000`-`600000`.
- [ ] `ROCKO_V10_HISTORY_CHARS` — Required: Optional — Prior-turn conversation budget folded into the v10 prompt; defaults to `6000`, accepts `1000`-`24000`.
- [ ] `ROCKO_V10_MODEL` — Required: Optional — Model that powers the Claude Agent SDK loop; defaults to `mistral-small-2603` (Mistral Small 4).
- [ ] `ROCKO_V10_MAX_TURNS` — Required: Optional — Maximum SDK agent turns; defaults to `10`, accepts 1-16.
- [ ] `ROCKO_V10_DECISION_TIMEOUT_MS` — Required: Optional — d1 gate deadline for ambiguous turns (clear-cut turns route locally without a call); defaults to `1500`, accepts `300`-`8000`.
- [ ] `ROCKO_V10_DIR` — Required: Optional — Directory holding the v10 SDK runner; defaults to `rocko-v10/` at the service root.
- [ ] `ROCKO_V10_RUNNER` — Required: Optional — Runner entrypoint (tests point this at a fake JSONL script); defaults to `<ROCKO_V10_DIR>/rocko.mjs`.
- [ ] `ROCKO_V10_NODE` — Required: Optional — Node executable used to spawn the runner; defaults to the server's Node.
- [ ] `ROCKO_V10_MODE` — Required: Optional — Force `direct` or `agentic` and skip the d1 mode gate (testing/ops).
- [ ] `ROCKO_V9_ROUTE_TIMEOUT_MS` — Required: Optional — v9 harness subprocess deadline for the whole agentic turn; defaults to `240000`, accepts `30000`-`600000`.
- [ ] `ROCKO_V9_HISTORY_CHARS` — Required: Optional — Prior-turn conversation budget folded into the v9 harness prompt; defaults to `6000`, accepts `1000`-`24000`.
- [ ] `ROCKO_V9_DIR` — Required: Optional — Directory holding the v9 Python harness (`rocko.py` and `skills/`); defaults to `rocko-v9/` at the service root.
- [ ] `ROCKO_PYTHON` — Required: Optional — Python executable used to spawn the v9 harness; defaults to `python3`.
- [ ] `ROCKO_V6_PLAN_TIMEOUT_MS` — Required: Optional — d1.2-ultra task and skill plan deadline for v6; defaults to `1100`, accepts `400`-`5000`.
- [ ] `ROCKO_V6_REVIEW_TIMEOUT_MS` — Required: Optional — d1.2-ultra draft review deadline; defaults to `800`, accepts `300`-`4000`. If it misses, a non-empty draft is presented.
- [ ] `ROCKO_V6_MAX_TURNS` — Required: Optional — Maximum answer turns after the first draft; defaults to `3`, accepts 1-6.
- [ ] `ROCKO_V6_MAX_TOKENS` — Required: Optional — Per-turn Liquid output ceiling for v6; defaults to `6144`, accepts `512`-`8192`. Direct answers are capped lower automatically.
- [ ] `ROCKO_V6_HISTORY_CHARS` — Required: Optional — v6 conversation budget in characters; defaults to `12000`, accepts `4000`-`48000`.
- [ ] `ROCKO_V6_THINKING` — Required: Optional — `auto` (default), `0` or `1`. Auto enables reasoning for research, action, code and high-complexity work.
- [ ] `ROCKO_V6_SEARCH_WAIT_MS` — Required: Optional — How long v6 waits for first-turn evidence before writing; defaults to `3500`.
- [ ] `ROCKO_V6_SEARCH_TIMEOUT_MS` — Required: Optional — Search API timeout for v6; defaults to `10000`.
- [ ] `ROCKO_V6_PAGE_FETCHES` — Required: Optional — Top search pages read in parallel; defaults to `2`, accepts 0-3.
- [ ] `ROCKO_V6_PAGE_FETCH_WAIT_MS` — Required: Optional — Per-page read cap; defaults to `1800`.
- [ ] `ROCKO_V6_SEARCH_BUDGET` — Required: Optional — Follow-up web-search calls available to the writer's tools; defaults to `1`, accepts 0-3.
- [ ] `ROCKO_V6_FETCH_BUDGET` — Required: Optional — Page reads available to the writer's tools; defaults to `2`, accepts 0-3.
- [ ] `ROCKO_V6_TOOL_ROUNDS` — Required: Optional — Maximum native tool-call rounds in one turn; defaults to `2`, accepts 1-3.
- [ ] `ROCKO_V6_ACTIONS_PER_ROUND` — Required: Optional — Tool calls executed per round; defaults to `3`, accepts 1-6.
- [ ] `ROCKO_V6_MCP_WAIT_MS` — Required: Optional — Maximum wait when connecting MCP servers for an action turn; defaults to `4000`.
- [ ] `ROCKO_V6_ROUTE_TIMEOUT_MS` — Required: Optional — v6 agent deadline; defaults to `90000`, accepts `30000`-`300000`.
- [ ] `ROCKO_V4_ARBITER_TIMEOUT_MS` — Required: Optional — Timeout for the single v4 arbiter call; defaults to `900`. If it misses the deadline, the local plan proceeds.
- [ ] `ROCKO_V4_MAX_TOKENS` — Required: Optional — v4 writer ceiling; defaults to `6144`, accepts `512`-`8192`.
- [ ] `ROCKO_V4_HISTORY_CHARS` — Required: Optional — v4 conversation budget in characters; defaults to `12000` and `24000` for research, code and visual turns.
- [ ] `ROCKO_V4_THINKING` — Required: Optional — Use `auto` (default), `0` or `1`. Auto keeps the reasoning pass off for short direct answers and on for research, code and complex documents.
- [ ] `ROCKO_V4_SEARCH_WAIT_MS` — Required: Optional — How long v4 waits for search evidence before it starts writing; defaults to `4500`.
- [ ] `ROCKO_V4_SEARCH_TIMEOUT_MS` — Required: Optional — Search API timeout for v4; defaults to `10000`.
- [ ] `ROCKO_V4_PAGE_FETCHES` — Required: Optional — Number of top search pages v4 reads in parallel before writing; defaults to `2`, accepts 0-3.
- [ ] `ROCKO_V4_TOOL_ROUNDS` — Required: Optional — Maximum bounded tool rounds for explicit connector or MCP requests; defaults to `2`, accepts 1-3.
- [ ] `ROCKO_ROUTE_TIMEOUT_MS` — Required: Optional — Total HTTP budget for one chat turn. Overrides the defaults: `90000` for v8, `120000` for v7, `90000` for v6, `60000` for v4, `240000` for v3 and `120000` for v1/v2.
- [ ] `ROCKO_DECISION_TIMEOUT_MS` — Required: Optional — d1.2-ultra decision timeout for legacy v1/v2 paths; defaults to `1500`.
- [ ] `ROCKO_PLAN_TIMEOUT_MS` — Required: Optional — Maximum time to wait for the v1 d1.2-ultra plan before streaming with the local plan; defaults to `300`.
- [ ] `ROCKO_MAX_TOKENS` — Required: Optional — Reply cap for legacy v1/v2; defaults to `8192`.
- [ ] `ROCKO_MAX_STEPS` — Required: Optional — Maximum tool steps the v1 agent loop may take before writing the final answer; defaults to `6` and accepts 1-12.
- [ ] `ROCKO_THINKING` — Required: Optional — Default for LFM3-1.7B's internal reasoning pass in v1. Set to `0` to disable it globally.
- [ ] `ROCKO_TRIAGE_TIMEOUT_MS` — Required: Optional — v3 task and skill decision timeout; defaults to `12000`.
- [ ] `ROCKO_RESEARCH_TIMEOUT_MS` — Required: Optional — v3 research sufficiency decision timeout; defaults to `12000`.
- [ ] `ROCKO_VERIFY_TIMEOUT_MS` — Required: Optional — v3 verifier decision timeout; defaults to `12000`.
- [ ] `ROCKO_V3_MAX_TOKENS` — Required: Optional — v3 writer cap; defaults to `8192`, accepts `1024`-`16384`.
- [ ] `ROCKO_V3_HISTORY_CHARS` — Required: Optional — v3 conversation budget in characters; defaults to `24000` and `40000` for research, code and visual turns.
- [ ] `ROCKO_V3_THINKING` — Required: Optional — Set to `0`/`1` to force the v3 writer's reasoning pass off/on.
- [ ] `ROCKO_V3_RESEARCH_ROUNDS` — Required: Optional — Maximum v3 research rounds before writing; defaults to `2` and accepts 1-4.
- [ ] `ROCKO_V3_VERIFY` — Required: Optional — Set to `0` to skip the v3 verifier and revision pass; defaults to `1`.
- [ ] `ROCKO_V2_MAX_TOKENS` — Required: Optional — Hard per-turn output cap for v2; the skill card supplies the normal value. Defaults to the skill value, capped at `4096`.
- [ ] `ROCKO_V2_HISTORY_CHARS` — Required: Optional — v2 conversation budget in characters; defaults to `20000` and `32000` for research/code turns.
- [ ] `ROCKO_V2_THINKING` — Required: Optional — Set to `0`/`1` to force reasoning off/on in v2. Unset lets hard skills such as code and debugging turn it on.
- [ ] `ROCKO_MCP_ALLOW_PRIVATE` — Required: Optional — Set to `1` to allow configured MCP servers on private-network hosts. Loopback hosts are already allowed.
- [ ] `ROCKO_MCP_SERVERS` — Required: Optional — JSON array of up to 3 remote MCP servers Rocko may call as tools. Each entry is `{"name":"notion","url":"https://mcp.notion.com/mcp","headers":{"Authorization":"Bearer ..."}}`. Connections use an 8s connect timeout and 30s call timeout. Public http/https hosts are allowed; loopback hosts are allowed automatically, and `ROCKO_MCP_ALLOW_PRIVATE=1` allows other private-network hosts for local testing.
- [ ] `COMPOSIO_API_KEY` — Required: Optional — Server-only Composio key. A project API key enables per-user managed OAuth connections for Gmail, Google Drive, Google Calendar, Notion, Slack, GitHub and Figma, and Rocko receives each signed-in user's connected apps as scoped MCP tools. A consumer key (`ck_...`) instead uses Composio Connect MCP and shares one set of app connections across every signed-in user. Set it in the deployment secret store, never in the client bundle.
- [ ] `COMPOSIO_API_BASE` — Required: Optional — Overrides the Composio REST base URL; defaults to `https://backend.composio.dev/api/v3.1`. Only needed for a proxy or self-hosted gateway.
- [ ] `PARALLEL_API_KEY` — Required: Yes for web search — Parallel AI key; Rocko can search and cite live sources.
- [ ] `PARALLEL_SEARCH_MODE` — Required: Optional — `turbo`, `fast`, `basic`, or `advanced`; defaults to `fast`.
- [ ] `PARALLEL_SEARCH_MAX_RESULTS` — Required: Optional — Default sources per search; defaults to `5` (max 10). The agent can choose 1-10 per call with `max_results`; the preflight sets quick=3, standard=5, deep=10.
- [ ] `PARALLEL_IMAGE_SEARCH_MODE` — Required: Optional — `fast` or `advanced`; defaults to `fast`.
- [ ] `PARALLEL_IMAGE_SEARCH_MAX_RESULTS` — Required: Optional — Legacy image-search cap. Image searches use the same 1-10 per-call limit and default as web search.
- [ ] `PARALLEL_SEARCH_BASE_URL` — Required: Optional — Defaults to `https://api.parallel.ai`.

## PostHog analytics and feature flags

- [ ] `VITE_POSTHOG_PROJECT_TOKEN` — Required: Optional — Build-time project token. Analytics is a no-op when unset.
- [ ] `VITE_POSTHOG_HOST` — Required: Optional — Defaults to US Cloud (`https://us.i.posthog.com`).
- [ ] `POSTHOG_PERSONAL_API_KEY` — Required: For flag sync — Used by `npm run posthog:flags`; never commit.
- [ ] `POSTHOG_PROJECT_ID` — Required: For flag sync — PostHog project id.
- [ ] `POSTHOG_PROJECT_TOKEN` — Required: Optional server-side — Server token when the API captures directly.
- [ ] `POSTHOG_APP_HOST` — Required: Optional — PostHog app origin.

## Observability and rate limiting

- [ ] `SENTRY_DSN` — Required: Optional — Server errors; no-op when unset.
- [ ] `SENTRY_RELEASE` — Required: Optional — Defaults to `RELEASE_VERSION`.
- [ ] `SENTRY_TRACES_SAMPLE_RATE` — Required: Optional — `0..1`.
- [ ] `VITE_SENTRY_DSN` — Required: Optional — Browser errors.
- [ ] `RATE_LIMIT_STORE` — Required: Optional — Shared rate-limit store.
- [ ] `SLOW_QUERY_LOG_MS` — Required: Optional — Log queries slower than this.
- [ ] `STATEMENT_TIMEOUT_MS` — Required: Optional — App pool query timeout.
- [ ] `SESSION_STATEMENT_TIMEOUT_MS` — Required: Optional — Session store query timeout.

## MCP, ChatGPT and widgets

- [ ] `MCP_PUBLIC_URL` — Required: Optional — Public MCP URL, e.g. `https://mcp.waitimo.com`.
- [ ] `CHATGPT_OAUTH_CLIENT_ID` — Required: Optional — Static OAuth fallback client.
- [ ] `CHATGPT_OAUTH_CLIENT_SECRET` — Required: Optional — Pair with the client id.
- [ ] `CHATGPT_OAUTH_SCOPE` — Required: Optional — Defaults to `read write`.
- [ ] `CHATGPT_OAUTH_REDIRECT_PREFIXES` — Required: Optional — Extra allowed redirect prefixes.
- [ ] `WIDGET_AUTH_SECRET` — Required: Optional — Signs widget auth.
- [ ] `BROADCAST_TRACKING_SECRET` — Required: Optional — Signs tracked broadcast links; falls back to `SESSION_SECRET`.

Worker-only variables live in the Wrangler files:

- [ ] `API_ORIGIN` — Worker: `wrangler.toml`, `wrangler.tenant.toml` — API origin for proxying.
- [ ] `CANONICAL_ORIGIN` — Worker: `wrangler.toml`, `wrangler.site.toml` — Canonical redirect target.
- [ ] `PAGES_ROLE` — Worker: `wrangler.toml`, `wrangler.tenant.toml` — `app` or `tenant`.
- [ ] `APP_HOSTS` — Worker: Pages — Host routing list.
- [ ] `REDIRECT_HOSTS` — Worker: Pages — Host routing list.
- [ ] `WAITIMO_API_ORIGIN` — Worker: `wrangler.mcp.toml` — MCP upstream origin.
- [ ] `WAITIMO_SITE_ORIGIN` — Worker: `wrangler.mcp.toml` — MCP upstream origin.
- [ ] `MCP_SERVER_NAME` — Worker: `wrangler.mcp.toml` — MCP metadata.
- [ ] `MCP_SERVER_VERSION` — Worker: `wrangler.mcp.toml` — MCP metadata.
- [ ] `SITE_ORIGIN` — Worker: `wrangler.site.toml` — Workspace-site host.
- [ ] `SITE_DOMAIN` — Worker: `wrangler.site.toml` — Workspace-site domain.

## Local development

Copy `.env.example` to `.env.local`, fill in `DATABASE_URL`, `SESSION_SECRET`,
`ENCRYPTION_KEY` and `RESEND_API_KEY`, then run `npm run dev` (it loads
`.env.local` automatically). Cloudflare Pages variables belong in `.dev.vars`,
copied from `.dev.vars.example`.
