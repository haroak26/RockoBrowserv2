# LaunchList vs Waitimo: feature gap analysis

**Date:** 25 October 2026  
**Waitimo baseline:** this repository, commit `a3b7115`  
**LaunchList baseline:** public pricing and feature list at <https://getlaunchlist.com/pricing> (read 25 October 2026)

> LaunchList's comparison pages are written by LaunchList. Treat its claims about itself as a product spec, not as neutral benchmark data, and re-check prices before quoting them externally.

## Short answer

LaunchList is **not** better at the core waitlist loop. Waitimo already has the harder, more differentiated parts: a real community surface, rewards, referrals, double opt-in, custom domains, email validation, and an all-in-one beta experience.

LaunchList is ahead on the **growth and lifecycle layer around the waitlist**:

- email campaigns and automations
- beta invite management
- audience tags, segments and pipeline stages
- public API, webhooks and official integrations
- advanced attribution and ad tracking

Those are the gaps a growth-stage founder will notice when comparing the two products side by side.

## Where Waitimo already matches or leads

| Capability | Waitimo today | Evidence |
|---|---|---|
| Referral links and queue jumps | Confirmed referrals move a member up 5 places | `shared/waitlist.ts:311` |
| Referral rewards | One rule per reward: X confirmed referrals unlocks a queue boost or coupon | `shared/rewards.ts` |
| Rewards and milestones | Referral, points, coupon, early-access and custom rewards | `shared/rewards.ts` |
| Double opt-in | Token-based confirmation and unsubscribe | `server/routes/waitlists.ts`, `replit.md:18` |
| Branded signup pages | Classic / Launch / custom HTML, brand kit, images, sections | `shared/waitlist.ts:280` |
| Custom domains | Unlimited on Business | `server/routes/custom-domains.ts`, `shared/schema.ts:463` |
| CSV import and export | Import into a waitlist; export subscribers | `client/src/pages/SubscribersPage.tsx:1266`, `:1303` |
| Email validation / enrichment | Email health, score and enrichment on subscribers | `shared/schema.ts:635` |
| Search indexing | Public waitlists are indexable on every plan | `shared/seo.ts:94`, `server/html-inject.ts:163` |
| Team roles and 2FA | Owner / admin / editor / viewer; TOTP 2FA | `shared/schema.ts:208`, `replit.md:11` |
| Per-signup status | Member area shows position and referral link | `client/src/components/community/CommunityApplicationView.tsx:502` |
| Community | Feed, groups, roadmap, changelog, announcements, feedback, widget | `shared/schema.ts:552-1045` |
| Arc Triage | Auto-classifies community posts into feedback | `server/lib/community/ai.ts` |
| Hide branding on entry paid plan | Basic can remove Waitimo branding | `shared/schema.ts:455` |
| No ad tracking by policy | Privacy policy says no tracking pixels | `client/src/pages/Privacy.tsx:121` |

## The gaps, in priority order

### P0: the gaps a growth-stage buyer will notice first

#### 1. Email campaigns and broadcasts

**LaunchList:** every paid plan from Collect ($9/month at 500 contacts) can email the whole list or a segment. Launch includes automations and a custom email domain.

**Waitimo today:** the closest thing to a campaign is publishing an announcement for community members, plus the automated welcome mail sent when a community launches. There is no general campaign builder, audience picker, scheduling, or send report. The docs list the mail Waitimo sends, and it is all transactional or announcement-based (`client/src/pages/DocsPage.tsx:1389`).

**Gap:** Waitimo cannot run a launch update, re-engagement email, or segment-specific broadcast from the product. This is the largest functional gap.

Evidence: `server/routes/announcements.ts:69` sends announcement email only; no campaign model or route exists.

#### 2. Email automations and sequences

**LaunchList:** Launch ($19/month at 500 contacts) adds automated emails: welcome series, referral reminders, launch countdowns, and other triggered flows.

**Waitimo today:** no automation engine. Waitimo's own roadmap lists "Email sequences" as *Next* (`client/src/pages/Roadmap.tsx:45`). The only automation-adjacent behaviour is the fixed welcome/approval mail sent when a community member confirms or is approved (`server/routes/waitlists.ts:3230`).

**Gap:** no way to write a sequence once and have it run for every signup. This is also the natural companion to campaigns: once campaigns exist, sequences are the next ask.

#### 3. Beta invite management

**LaunchList:** invite people off the waitlist in batches, with personal codes that expire, a claim page, an invite funnel, API redemption, automatic invites (e.g. at 3 referrals or launch day), and branded / seat-limited invite codes.

**Waitimo today:** community access can be automatic, reviewed, or held until launch, and the launch flow can welcome members automatically. Waitimo also has private community group invitations and team invitations. It has **no waitlist invite batches, invite codes, expiry, claim page, or invite funnel**.

Closest existing pieces:

- community approval modes: `shared/community.ts`
- group invites: `shared/community-groups.ts`
- team invites: `server/routes/remaining.ts:883`

**Gap:** Waitimo can collect a list and gate a community, but it cannot run the "invite 50 people from the waitlist this week" workflow that LaunchList is built around.

#### 4. Audience tags, pipeline stages and saved segments

**LaunchList:** tags, pipeline stages (waitlist → invited → joined → converted), built-in and saved segments that can be emailed and exported, plus a full contact profile.

**Waitimo today:** subscribers have status (`pending`, `confirmed`, `unsubscribed`), a waitlist, source, custom form fields, referrals and community state. The members page filters by status, waitlist, search and sort. There are no tags, no editable pipeline stages, and no saved segments. See `shared/schema.ts:610` and `client/src/pages/SubscribersPage.tsx:1300`.

**Gap:** Waitimo can view and export the list, but it cannot organize it into reusable cohorts. This blocks meaningful campaigns and reporting even if campaigns are added later.

#### 5. Public API, webhooks and official integrations

**LaunchList:** API access, webhooks (1 endpoint on Collect, unlimited on Launch/Grow), official Zapier, Make, Slack and Google Sheets apps, plus an MCP endpoint for AI agents.

**Waitimo today:** the app has a complete internal session-authenticated API, and public endpoints exist only for waitlist subscribe/confirm, the public community page, the widget, domain resolution and unsubscribe. `PLAN_LIMITS` defines an `apiAccess` flag (`shared/schema.ts:422`) and sets it to `true` on Basic and Business, but no public API-key UI or scoped-key route exists. The only webhook is the inbound Stripe billing webhook (`server/routes/remaining.ts:1156`).

Waitimo's own roadmap lists "Integrations" as *Next* and "Public API" as *Later* (`client/src/pages/Roadmap.tsx:50`, `:72`).

**Gap:** no way for a customer to push new signups into their CRM, Slack, or data warehouse. The unused `apiAccess` plan flag is also a pricing-page inconsistency that should be implemented or removed.

#### 6. Scale and packaging

**LaunchList:**

- Free: 100 contacts, 1 project
- Collect: from $9/month, 500 contacts, includes 1 custom domain and email campaigns
- Up to 100,000 contacts self-serve; Enterprise above that
- Yearly billing with two months free
- Team seats: 3 / 10 / unlimited

**Waitimo:**

- Free: unlimited subscribers, 1 waitlist
- Basic: $10/month, unlimited subscribers, **no custom domain**
- Business: $30/month, unlimited subscribers, unlimited custom domains, 5 editors
- Monthly billing only
- No per-member cap on any plan

Evidence: `shared/schema.ts:440-464`, `client/src/components/PricingSection.tsx:142`.

**Gap:** Waitimo has no annual billing. Its $10 Basic plan lacks a custom domain, while LaunchList's $9 Collect plan includes one. The free-tier comparison is mixed: LaunchList gives 100 contacts, Waitimo gives unlimited members plus a community board that LaunchList does not have.

### P1: meaningful differentiators

#### 7. Advanced analytics and attribution

**LaunchList:** signups by source and referring site, device, browser, language, country; advanced analytics history (28 days free, 90 days Collect, 12 months Launch, all time Grow); ad and analytics tags for Google Ads, Meta Pixel, Plausible and PostHog, with a consent banner.

**Waitimo today:** analytics covers signups over time (confirmed vs pending), totals, referral share, per-waitlist breakdown, top referrers, and 7/30/90-day ranges. See `client/src/pages/AnalyticsPage.tsx:24-70`. There is no channel/referrer/device/browser/language breakdown and no ad-pixel support.

UTM capture is also absent: the subscribe schema accepts only `ref` and the bot honeypot (`shared/waitlist.ts:735`), and `source` is filled from the user agent, not campaign parameters (`server/routes/waitlists.ts:2288`).

**Gap:** Waitimo can show growth, but not where growth came from.

#### 8. Arc Create (AI page builder)

**LaunchList:** describe the product and get a finished launch page; included on every plan during beta.

**Waitimo today:** Arc Create turns one short brief into a complete waitlist page, copy, palette and form. Manual templates, sections, brand controls and custom HTML/CSS remain available. Arc (`server/lib/arc-create.ts`) runs the builder, and Arc Triage (`server/lib/community/ai.ts`) sorts community feedback.

**Gap:** the core AI page builder is covered. Remaining polish is per-page share images, localisation and a test mode.

#### 9. Email editor, templates, custom sending domain and delivery logs

**LaunchList:** visual email editor and reusable templates, custom email domain on Launch, delivery logs and unsubscribe.

**Waitimo today:**

- Waitimo sends fixed React email templates from `<project-slug>@waitimo.site` (`replit.md:12`); there is no custom sending domain.
- The only user-editable email is the community welcome subject/body (`shared/community.ts:118`, `server/routes/waitlists.ts:3230`).
- `projects.email_templates` was added and then dropped (`migrations/0046_project_email_templates.sql`, `migrations/0071_drop_email_templates.sql`), so the pricing claim of "Editable templates for confirmations and announcements" (`client/src/components/PricingSection.tsx:48`) is not backed by the current schema.
- Unsubscribe is present; per-email delivery logs are not. Failures are logged to the server console (`server/email.ts:144`), not exposed as a customer-facing log.

**Gap:** no branded sending domain and no template/campaign editor. The internal template-editor claim should be fixed on the pricing page either way.

#### 10. Launch-day tooling

**LaunchList:** launch countdown, launch checklist, a "go live" button, and ready-made share posts.

**Waitimo today:** a community launch switch, launch checklist documentation, announcement banners, and a public changelog. There is no countdown widget, share-post generator, or product-level launch-day workflow.

**Gap:** partial. Waitimo covers the state change and announcement; LaunchList covers the surrounding launch-day ritual.

#### 11. Form depth

**LaunchList:** conditional logic, saved form styles, post-signup surveys with answers on the contact profile, hidden fields and UTM capture, custom thank-you page or redirect, per-page social share images, and translated forms/emails in 17 languages.

**Waitimo today:**

- Custom fields: text, email, URL, select, long text; up to 8 fields (`shared/waitlist.ts:64`). No conditional logic and no cross-waitlist saved styles.
- No post-signup survey builder; custom fields are collected at signup and stored with the subscriber.
- Success copy and custom success HTML exist (`client/src/components/waitlist/custom.ts:63`), but there is no built-in redirect setting.
- Per-page social cards are not generated: the app ships one static `og:image` (`client/index.html:39`), and dynamic pages only swap title, description and URL (`server/html-inject.ts:158`).
- No localisation; the UI and generated emails are English.

**Gap:** Waitimo's forms are solid for a beta waitlist but thinner than LaunchList's for experimentation and international launches.

#### 12. Embed breadth

**LaunchList:** inline, popup, plain HTML and React embeds.

**Waitimo today:** the embeddable widget has a Join tab that can subscribe visitors to up to 5 waitlists (`shared/widget.ts:45`, `:70`). That is a real embedded signup form, but it is the only embed format: no inline snippet, plain-HTML form, or headless/React component.

**Gap:** partial. Waitimo can capture signups on another site, but not with the embedding flexibility LaunchList offers.

#### 13. Referral and social extras

**LaunchList:** points for follows and shares, position head start, and embeddable social-proof widgets (signup counter, leaderboard, milestone, countdown).

**Waitimo today:** points come only from confirmed referrals (`shared/rewards.ts:296`); positions always start at 1 (`server/routes/waitlists.ts:2285`); the waitlist shows a count and recent members, but there are no embeddable social-proof widgets.

**Gap:** smaller, but these are cheap growth levers LaunchList bundles into the referral product.

#### 14. Migration from other waitlist tools

**LaunchList:** import from Waitlister, GetWaitlist, Prefinery, KickoffLabs and Viral Loops, preserving referral codes and who referred whom.

**Waitimo today:** CSV import only (`client/src/pages/SubscribersPage.tsx:1266`), with dedupe against existing emails. It does not preserve the referral graph from another tool.

**Gap:** switching costs are higher for a team already running a waitlist elsewhere.

#### 15. Test mode

**LaunchList:** test signups that do not count toward the plan.

**Waitimo today:** no test mode. Resubmitting a confirmed email is handled, but there is no way to simulate a signup, email and referral flow without polluting the list.

**Gap:** low frequency, but useful during setup and demos.

### P2: smaller gaps

| Gap | LaunchList | Waitimo today | Status |
|---|---|---|---|
| RSS / syndicated updates feed | Changelog with RSS | Public changelog page, no RSS | Missing |
| Email delivery log | Per-email delivery log | Server-console warnings only | Missing |
| Bring-your-own CAPTCHA | Turnstile / reCAPTCHA keys | Honeypot + rate limiting + email verification | Partial |
| All-time analytics history | Grow plan | Fixed 7/30/90-day ranges | Missing |
| Team seats above 5 | 10 / unlimited | 5 editors on Business | Missing |
| Annual billing | 2 months free | Monthly only | Missing |
| 100,000+ contacts | Self-serve to 100k, Enterprise above | Unlimited members on every plan | Not a gap |
| Contact retention controls | GDPR erasure and retention | Subscriber and account deletion; no configurable retention | Partial |
| A/B test signup pages | Not listed by LaunchList | Not implemented; Waitimo roadmap "Later" | Not a LaunchList gap |

## Internal inconsistencies found during the audit

These are worth fixing regardless of the LaunchList comparison:

1. **`apiAccess` is sold but not implemented.** Basic and Business set `apiAccess: true` in `shared/schema.ts:453` and `:461`, but there is no public API key, scoped route, or UI.
2. **"Editable templates for confirmations and announcements" is not in the schema.** The `projects.email_templates` column was dropped in `migrations/0071_drop_email_templates.sql`; only the community welcome email has editable subject/body.
3. **The public roadmap is stale.** Its "Now" column still lists CSV import, custom domains and referral leaderboards, all of which are already shipped (`client/src/pages/Roadmap.tsx:20-35`). "Team roles and permissions" is also already implemented but still sits in *Next* (`:55`). Move shipped items out so the roadmap can be trusted as a gap list.

## Suggested build order

1. **Campaigns + one automation sequence** — closes the biggest revenue and retention gap, and makes segments useful.
2. **Beta invite codes and batches** — the core "private beta" workflow Waitimo currently lacks.
3. **Tags + saved segments** — the foundation campaigns, exports and analytics need.
4. **Public API + outbound webhooks + Zapier/Slack** — removes the "data silo" objection.
5. **Custom email domain + email editor/templates** — makes campaigns feel first-party.
6. **Advanced analytics + UTM capture** — answers "where did these signups come from?"
7. **Plan changes** — annual billing and a custom domain on Basic.
8. **Arc Create polish: per-page share images, localisation, test mode** — demo wins.

## Appendix: full LaunchList capability checklist

| LaunchList capability | Waitimo status | Note |
|---|---|---|
| AI page builder | Present | Arc Create builds from one prompt; manual templates remain |
| Launch page builder | Present | Classic / Launch / custom HTML |
| Brand kit | Present | Per-waitlist logo, colours, typography |
| Social share images | Partial | One static site-wide OG image; no per-page generation |
| Remove branding | Present | Basic and Business |
| Search engine indexing | Present | All plans |
| Embeddable forms | Partial | Widget Join tab only; no inline/plain-HTML/React/headless |
| Form builder | Present | Up to 8 fields; 5 field types |
| Conditional logic | Missing | — |
| Signup surveys | Partial | Custom signup fields; no survey builder or answer analytics |
| Saved form styles | Missing | — |
| Custom thank-you page | Partial | Success copy and custom HTML; no redirect |
| Hidden fields / UTM capture | Missing | Only `ref` is accepted |
| Social-proof widgets | Partial | On-page count, recent members, leaderboard; no embeddable widgets |
| Double opt-in | Present | — |
| Spam / fraud protection | Partial | Honeypot, rate limits, email health; no BYO CAPTCHA |
| Translated forms / emails | Missing | English only |
| Updates feed with RSS | Partial | Public changelog; no RSS |
| Referral program | Present | — |
| Status page per signup | Present | Member area shows position and referral link |
| Leaderboard | Present | — |
| Rewards / milestones | Present | Richer than LaunchList's basic rewards |
| Points for follows / shares | Missing | Points only from referrals |
| Position head start | Missing | Positions start at 1 |
| Beta invitations | Missing | Community approval modes and group invites exist, but no waitlist invite batches/codes |
| Automatic invites | Missing | No invite automation |
| Branded invite codes | Missing | — |
| Contact profiles | Present | Subscriber detail with fields, referrals, community activity |
| Tags | Missing | — |
| Pipeline stages | Missing | Only pending/confirmed/unsubscribed and community state |
| Segments | Partial | Status/waitlist/search filters; no saved segments |
| CSV import / export | Present | Generic CSV only |
| Import from other waitlist tools | Missing | — |
| Email validation | Present | Email health and enrichment |
| Test mode | Missing | — |
| Confirmation / welcome email | Present | Fixed templates |
| Email editor / templates | Partial | Community welcome subject/body editable only |
| Email campaigns | Missing | Announcement emails only |
| Email automations | Missing | Roadmap "Next" |
| Launch Day tools | Partial | Community launch switch and docs checklist; no countdown/share posts |
| Custom email domain | Missing | Sends from `waitimo.site` |
| Delivery logs | Missing | Console warnings only |
| Signup analytics | Present | — |
| Advanced analytics | Missing | No channels, devices, browsers or languages |
| Analytics history | Partial | 7/30/90 days only |
| Signup notifications | Present | In-app notifications and first-member email |
| Ad / analytics tracking | Missing | Deliberately no tracking pixels |
| Public API | Missing | `apiAccess` flag is unused |
| Outbound webhooks | Missing | Only inbound Stripe webhook |
| Zapier / Make / Slack / Sheets | Missing | Roadmap "Next" |
| Headless / React embeds | Missing | Widget only |
| MCP for AI agents | Missing | — |
| Roles and permissions | Present | Owner / admin / editor / viewer |
| Two-factor sign-in | Present | TOTP |
| GDPR erasure and retention | Partial | Deletion exists; no configurable retention |
| Live chat / priority support | Partial | Priority support on Business |
| 100,000+ contacts | Missing | Unlimited members on every plan |
| Annual billing | Missing | Monthly only |
