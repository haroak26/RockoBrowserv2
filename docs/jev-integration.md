# Using Jev (TypeSafe System One) in Waitimo

Jev is TypeSafe AI's System One model: you send a `state` plus a map of typed
questions and get back structured decisions with calibrated confidence in
70–500ms. It does not generate text, so there is no output to parse and no
hallucinated structure. That makes it a good fit for Waitimo's high-volume,
low-stakes judgments (spam, triage, categorization, sentiment) — not for
anything generative.

- Docs: https://docs.typesafe.ai
- API: `POST https://api.typesafe.ai/v1/systemone`
- Models: `jev-latest`, `jev-preview`, `jev-1.13.0`
- Primitives: `noul` (boolean probability), `choice` (one of a fixed set),
  `score` (ordered rubric grading)
- Price: ~$0.042 / M input tokens, output free

## Where it fits

### 1. Signup spam gate

**Hook:** `POST /api/public/waitlists/:slug/subscribe`
(`server/routes/waitlists.ts:1473`)

One batched call per signup:

- `noul` — "is this a genuine signup?"
- `score` — "spam risk 0–3"
- `choice` — `bot | low | real`

Auto-drop only at high confidence. Keep the honeypot (`company_website`) and
rate limiters as the deterministic first line.

### 2. Application triage

**Hook:** `applyCommunityDecision` (`server/routes/waitlists.ts:2255`) and
`applyCommunityOnConfirm` (`server/routes/waitlists.ts:2318`)

`score` each application against the founder's criteria in the waitlist config
(`waitlist_subscribers.fields`). Auto-approve high-confidence matches, flag mid
scores for human review, leave low scores in the queue. Surface score +
confidence in the approvals table.

### 3. Feedback insights (Phase 4)

**Hook:** `POST /api/communities/mine/feedback`
(`server/routes/community-insights.ts:480`) and
`POST /api/community-groups/:id/posts` (`server/routes/community-groups.ts:667`)

Per post, one call:

- `choice` — category
- `score` — sentiment / urgency
- `noul` — bug vs feature request

Store the decision, then aggregate into "top requested" and duplicate
detection. This replaces the planned LLM analysis in `TODO.md:130` with
something cheaper and faster.

### 4. Community moderation

**Hook:** same insert points as feedback

There is no content moderation today. A `noul` spam/toxic gate before insert is
a quick win.

## How to call it well

- Install the official SDK: `npm i @typesafe-ai/sdk`.
- Keep `TYPESAFE_API_KEY` server-side only. There is no AI code in the repo
  yet; `OPENAI_API_KEY` in `render.yaml:86` is declared but unused.
- Batch every question about the same state into **one** request. Questions
  are evaluated in parallel, so extra questions cost tokens but almost no
  latency.
- Set a confidence threshold per action and act only above it. Below the
  threshold, queue for a human or fall back to deterministic rules. Never
  binary-trust the output.
- Fail open with a timeout. Signups and feedback must not break when Jev is
  down.
- Persist `{ answer, probabilities, confidence, model: "jev-latest" }` next to
  the row (subscriber, feedback post, etc.) so decisions can be audited and
  thresholds tuned after the first few hundred outcomes.
- Put the questions in `server/lib/jev.ts` as typed constants and
  Zod-validate the response contract, matching existing patterns in `shared/`.

## Suggested pilot

Start with the signup spam gate or an application scorer behind an env flag,
measure precision/recall against the existing honeypot + manual approvals, then
expand to the feedback insights once thresholds are calibrated.
