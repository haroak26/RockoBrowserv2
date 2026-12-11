# Arc Create

Arc is Waitimo's AI agent. Every AI surface uses that one name: **Arc Autofill** fills a
workspace from a website, **Arc Create** builds a waitlist, and **Arc Triage**
sorts community feedback.

Arc Create turns one short brief into a complete, editable waitlist.

## Entry point

`Create waitlist` opens straight into Arc Create:

- **Arc Create** — one prompt, then the server designs the page, copy, palette
  and form.
- **Start blank** — the existing name-first flow, available from the same modal.

## The prompt

There are no interview steps. The maker writes a name and a sentence:

> Acme, an AI code review tool for busy engineering teams.

Three starter chips fill the prompt for common launches. A brand colour picker
lets the maker steer the palette. The footer button shows the Arc build state
and the modal cannot be dismissed while the draft is being generated.

While the model works, the modal names each phase (`Reading your brief`,
`Writing the copy`, `Choosing type and colour`, `Building the form`,
`Polishing the page`) and fills a progress bar, so the wait feels designed
rather than indeterminate.

## What Arc controls

The model returns a single JSON object. The server merges it over the template
defaults, so Arc can set:

- waitlist name and template (`round`, `launch`, `studio`)
- brand accent, button and background colours
- custom per-element colours (headline, subheadline, note, count, button)
- typography, heading weight, radius and alignment
- headline, subheadline, eyebrow, CTA and small print
- 2–4 content sections and their items
- signup form fields (`text`, `email`, `url`, `select`, `longtext`)
- multi-page flow pages, progress style and CTA copy
- success copy and referral visibility

## Guardrails

- `POST /api/waitlists/auto-draft` requires an authenticated project writer.
- The route accepts the new `prompt` field and still accepts the old four-part
  `answers` payload so cached clients keep working during a deploy.
- Liquid AI is configured with `LIQUID_API_KEY`, separate from the Cloudflare
  credentials used for Pages and custom domains.
- The model is `lfm3-1.7b` by default. `ARC_CREATE_MODEL` overrides it;
  `AUTO_LIST_MODEL` is kept as a fallback.
- The reply is merged onto `defaultWaitlistConfig`, normalised and validated
  with `waitlistConfigSchema`. Invalid drafts return `502` and never reach the
  database.
- `custom` is not an Arc Create output; the model is restricted to the three
  built-in templates.
- An `email` field is always present and required, keys are repaired to the
  Waitimo format, and section/page ids are sanitised.
- The draft is created through the normal `POST /api/waitlists` path, so plan
  limits, slug generation, community linking and domain claiming stay intact.
- If Liquid AI is unavailable the UI shows a retry message and the maker can
  fall back to a blank page.

## Files

- `client/src/components/CreateWaitlistPopup.tsx` — Arc Create prompt, starters, build states and success UI
- `server/lib/arc-create.ts` — prompt, merge, repair and validation
- `server/lib/community/ai.ts` — shared Liquid AI transport
- `server/lib/liquid.ts` — Liquid chat and d1.1 decision transport
- `server/routes/waitlists.ts` — `POST /api/waitlists/auto-draft`
- `shared/waitlist.ts` — `createWaitlistSchema` accepts a complete `config`
