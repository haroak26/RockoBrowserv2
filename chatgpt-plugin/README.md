# Rocko ChatGPT plugin

ChatGPT's current custom-app flow connects to the remote MCP server at
`https://mcp.askrocko.com/mcp`. The manifest and OpenAPI spec in this folder are
kept for older plugin clients; new connections use OAuth discovery and PKCE.

## Files

- `.well-known/ai-plugin.json` — ChatGPT plugin manifest
- `openapi.json` — OpenAPI 3.0 specification

## Hosting

Both files must be served from the same domain:

- Manifest: `https://askrocko.com/.well-known/ai-plugin.json`
- OpenAPI spec: `https://askrocko.com/openapi.json`

The copies in `client/public/` are what Cloudflare Pages serves.

## Authentication

The plugin uses Rocko OAuth:

- Protected resource metadata: `https://mcp.askrocko.com/.well-known/oauth-protected-resource`
- Authorization server metadata: `https://askrocko.com/.well-known/oauth-authorization-server`
- Authorization page: `https://askrocko.com/oauth/authorize`
- Token endpoint: `https://askrocko.com/api/oauth/token`
- Scope: `read write`

ChatGPT uses its client metadata document (CIMD) and PKCE, so no shared client
secret is required for new connections. A static client (`waitimo-chatgpt`) is
still supported for user-defined OAuth clients; set
`CHATGPT_OAUTH_CLIENT_SECRET` on Render to enable it.

Users can pre-allow ChatGPT in **Account → Connectors**. If they have not
pre-allowed it, ChatGPT opens the consent page at `/oauth/authorize` and the
user approves the request there. The Integrations page also lists active
connections and lets the user revoke them.

OAuth access tokens are limited to these workspace endpoints:

- `GET /api/projects`
- `POST /api/projects` — create a workspace with a name, domain, tagline and brand
- `GET /api/waitlists?projectId=...`
- `GET /api/projects/waitlist-stats?projectId=...`
- `GET /api/waitlists/{waitlistId}/subscribers`
- `POST /api/waitlists` — create a draft waitlist with sections and form fields
- `PATCH /api/waitlists/{waitlistId}/status` — publish or pause signups

Connectors cannot close or delete a workspace or waitlist, send email, change
billing or manage the account.

Public endpoints need no authentication:

- `GET /api/featured`
- `GET /api/public/workspaces/{workspaceSlug}/waitlists/{waitlistSlug}`
- `GET /api/communities/{slug}`

## Local preview

Serve this folder as the web root, for example:

```sh
npx serve chatgpt-plugin
```

ChatGPT requires HTTPS for plugin domains, so use a tunnel for local testing.
