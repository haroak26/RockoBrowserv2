# Waitimo Notion Connector

Working notes for connecting Waitimo accounts to Notion via OAuth.

## Notion integration

Create a **public integration** at <https://www.notion.so/my-integrations>:

- **Name:** Waitimo Notion Connector
- **Website:** `https://waitimo.com`
- **Redirect URI:** `https://connectors.waitimo.com/callback`
- **Capabilities:**
  - `Read content` — required
  - `Insert content` — only if we write waitlists/members into Notion
  - `Update content` — only if we update existing Notion pages/databases

After creating the integration:

- Copy the **OAuth client ID** and **client secret** into the deployment
  environment as `NOTION_CLIENT_ID` and `NOTION_CLIENT_SECRET`. Never commit
  them.
- A user must still add the integration to the target Notion page/database
  (Notion → Connections) before it can read or write that content.

### Notion OAuth endpoints

| Purpose | URL |
| --- | --- |
| Authorize | `https://api.notion.com/v1/oauth/authorize` |
| Token exchange | `https://api.notion.com/v1/oauth/token` |

Authorize query params: `owner=user`, `client_id`, `redirect_uri`,
`response_type=code`.

Token exchange uses HTTP Basic auth with `client_id:client_secret` and the same
`redirect_uri`.

## Redirect URLs

| Service | URL |
| --- | --- |
| Notion callback | `https://connectors.waitimo.com/callback` |

If we move auth to Auth0:

- Callback URLs: `https://waitimo.com/api/auth/callback`,
  `https://connectors.waitimo.com/callback`
- Logout URLs: `https://waitimo.com`, `https://auth.waitimo.com`
- Web origins: `https://waitimo.com`, `https://auth.waitimo.com`,
  `https://connectors.waitimo.com`

`auth.waitimo.com` is now a separate Cloudflare Pages project running
Waitimo's built-in auth/onboarding bundle, not an Auth0 CNAME. The session
cookie is widened to `.waitimo.com` (`SESSION_COOKIE_DOMAIN`) so `waitimo.com`
and `auth.waitimo.com` share the login session.

## Cloudflare setup

Planned hostnames:

- `auth.waitimo.com` — auth pages
- `connectors.waitimo.com` — OAuth callbacks/connector pages for ChatGPT and Notion

Cloudflare account ID: `1e9a0fadb13e6ce70c52068056c1eb64`

Most Pages projects are linked to GitHub `haroak26/Waitimo`, branch `main`
(except `waitimo-auth`, which is deployed explicitly):

| Project | Build command | Output |
| --- | --- | --- |
| `waitimo` | `npm run build:client` | `dist/public` |
| `devbase` | `npm run build:client` | `dist/public` |
| `waitimo-custom-domain` | `npm run build:tenant` | `dist/tenant` |
| `waitimo-site` | `npm run build:tenant` | `dist/tenant` |
| `waitimo-auth` | `npm run build:auth` | `dist/auth` |

`auth.waitimo.com` is live. `connectors.waitimo.com` has no DNS record yet.

### Decision needed

1. **Auth:** decided — keep Waitimo's built-in auth on the `waitimo-auth` Pages
   project. Auth0 is not used.
2. **Pages layout:** `auth.waitimo.com` is a separate project with a shared
   `.waitimo.com` session cookie. `connectors.waitimo.com` still needs a host
   and Pages/DNS decision.
3. **Notion scope:** read-only, or sync waitlist members into a Notion database?

## Current OAuth implementation

The repo already has a ChatGPT OAuth provider:

- Consent page: `https://waitimo.com/oauth/authorize`
  (`client/src/pages/OAuthAuthorize.tsx`)
- Grant/connection APIs: `/api/oauth/grants`, `/api/oauth/connections`
- Authorize/deny/token endpoints: `/api/oauth/authorize`, `/api/oauth/deny`,
  `/api/oauth/token` (`server/routes/oauth.ts`)
- Token storage: `mcp_oauth_codes`, `mcp_oauth_tokens`, `mcp_oauth_grants`
- Settings UI: Account → Integrations
  (`client/src/components/account/IntegrationsSettingsPage.tsx`)
- ChatGPT plugin files: `chatgpt-plugin/` and `client/public/.well-known/ai-plugin.json`

Notion is not implemented yet. A Notion connector will need:

- OAuth connect/callback routes
- Token storage (encrypted) scoped to the Waitimo account
- A Connections/settings UI entry
- Revoke/disconnect handling
- A decision on what data is synced and in which direction

## Security notes

- Never commit the Notion client secret or Cloudflare API tokens.
- The Cloudflare API token shared during planning must be rotated.
- `connectors.waitimo.com` will handle OAuth callbacks; keep it limited to
  callback/connector routes and do not expose the full app there.
- OAuth state must be validated on callback to prevent CSRF.
