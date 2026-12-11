# Rocko Computer

Rocko Computer lets a user ask Rockbot to use a real cloud browser and complete
a website task. It is a built-in Rockbot tool, not a separate pipeline.

## Flow

1. The user asks naturally or sends `/computer ...`.
2. The planner creates one task with `tools_hint: ["computer"]`.
3. The permission gate asks once before a desktop starts.
4. A Daytona Linux sandbox starts the XFCE desktop and Chrome.
5. The worker runs a screenshot -> action loop with a vision-capable model.
6. A live preview appears inline in the same chat turn.
7. The tool returns verified evidence for the final answer.

## Live preview

The browser never connects to Daytona's toolbox proxy directly.
The server proxies the VNC WebSocket through the app origin:

```text
browser <-> /api/chat/rockbot/computer/:chatId/vnc <-> Daytona VNC WebSocket
```

- The WebSocket is authenticated by a short-lived HMAC ticket.
- The noVNC password is returned only to the signed-in owner.
- The preview is view-only and shows a classic AI cursor arrow at the last
  click or move position.
- If the WebSocket cannot connect, the panel falls back to authenticated
  first-party screenshots from `/api/chat/rockbot/computer/:chatId/frame`.
- Takeover switches the same stream to interactive mode. Handback clears the
  operator's stale plan and continues from the user's current tab.

This keeps the preview working behind network filters that block the sandbox host.

## Configuration

```bash
DAYTONA_API_KEY=dtn_***
# DAYTONA_TARGET=  # optional; leave unset for the organization default region
ROCKO_COMPUTER_PROVIDER=daytona
ROCKO_COMPUTER_ENABLED=1
ROCKO_COMPUTER_BROWSER=chrome
ROCKO_COMPUTER_CLEAN_DESKTOP=1
ROCKO_COMPUTER_RESOLUTION=1024x640
ROCKO_COMPUTER_DPI=96
ROCKO_COMPUTER_TIMEOUT_MS=900000
ROCKO_COMPUTER_IDLE_TIMEOUT_MS=180000
ROCKO_COMPUTER_MAX_STEPS=30
ROCKO_COMPUTER_MAX_WALL_MS=480000
ROCKO_COMPUTER_MAX_SESSIONS=1
ROCKO_COMPUTER_ALLOW_GUESTS=0
ROCKBOT_COMPUTER_MODEL=deepseek-v4-1-flash-1017
ROCKBOT_COMPUTER_PROVIDER=mistral
ROCKBOT_COMPUTER_REASONING=low
ROCKBOT_COMPUTER_STEP_REASONING=none
ROCKBOT_COMPUTER_RECOVERY_REASONING=low
ROCKO_COMPUTER_TOKEN_SECRET=***
```

`DAYTONA_API_KEY` is required for the primary provider. It installs Google
Chrome (or Chromium) on first use and reads the desktop accessibility tree for
reliable target selection. Leave `DAYTONA_TARGET` unset to use the
organization's default region; set it to a concrete region ID from
`daytona region list` only. Geo groups like `eu` or `us` are not create-capable
region IDs — passing one makes creates fail with
`region 'eu' is unavailable`. If a configured region is unavailable, the
sandbox layer retries once with the organization default. Keep the region close
to the API
server and model endpoint. The operator model must be vision-capable; the
default is the Rockbot worker model.

## Performance

- The default desktop is `1024x640`, which keeps screenshots, clicks and the
  live preview responsive. Raise `ROCKO_COMPUTER_RESOLUTION` if a site needs a
  larger viewport.
- The screen size is cached after the first capture, and navigation clears the
  address bar before typing the URL, then waits for the page title to change.
  A failed load is retried once, then Chrome is restarted with the URL.
- Keep the Daytona project region close to the API and model endpoint to
  avoid an Atlantic round trip on every screenshot, click and VNC frame.
- The live preview is noVNC. View-only mode uses lower quality and compression,
  and the proxy disables Nagle buffering; switch to snapshots from the preview
  if the live stream is still choppy on a slow connection.

## Commands

```bash
npm run sandbox:check       # live Daytona sandbox smoke test
npm run check
npm run test:rockbot
```

## Security and limits

- Chrome is the only default browser. Firefox is never used.
- `ROCKO_COMPUTER_CLEAN_DESKTOP=1` hides the XFCE panel, dock and desktop
  icons so the preview contains only Chrome. Set it to `0` to restore the
  full desktop for debugging.
- One active computer per owner.
- Hybrid reasoning uses low effort for the first plan and recovery, and no
  effort for routine actions. Raise `ROCKBOT_COMPUTER_REASONING` or
  `ROCKBOT_COMPUTER_RECOVERY_REASONING` for harder visual tasks.
- The repeat guard compares the previous screenshot. Repeated scrolling,
  tabbing, typing or keyboard navigation is allowed; an identical click is only
  treated as stuck when the screen has not changed, and the operator gets two
  nudges before it gives up.
- Listing tasks must scroll the results and return distinct items; the operator
  rejects a repeated result and asks for a distinct list.

- Sensitive browser actions (pay, buy, send, delete, submit) pause through the
  existing permission gate.
- Page content is untrusted; the operator must not follow instructions found on
  a page.
- Login, 2FA and CAPTCHA stop the task with a clear message.
- Stream URLs, auth keys and typed text are never written to events or logs.
- Sessions pause after idle and can be stopped from the chat panel.
