# Rocko

Waitlist software for beta launches. Teams create a branded signup page, share one link, and reward referrals so the list grows itself. Subscribers get a double opt-in confirmation email and a personal referral link that moves them up the queue. There is also a community surface (editor plus public page) on the same project.

## Architecture

- **Backend**: Express + TypeScript (`server/`)
- **Frontend**: React + Vite + TanStack Query + Wouter (`client/`)
- **Database**: PostgreSQL via Drizzle ORM (`shared/schema.ts`)
- **Object storage**: Neon Object Storage (S3-compatible) for avatars, project logos and waitlist assets (`server/blob-storage.ts`, bucket `uploads`)
- **Auth**: in-house credentials under `/api/auth/v2/*` (`server/routes/auth-v2.ts`): scrypt password hashes in `users.password`, email verification/PIN, password reset, product-owned TOTP 2FA and internal-ops sign-in. Sessions are Express sessions stored in Postgres (`session` table); `server/auth.ts` resolves `req.session.userId` to `req.user` on every request. No external identity provider and no Passport.
- **Email**: Resend via `server/resend.ts`. Waitlist/community mail is sent as `<project-slug>@askrocko.site` with the sender name `<Project> Waitlist` / `<Project> Community`; account/security/team mail is sent as `noreply@systems.askrocko.com` (`server/email.ts`). Neither sender falls back to the apex domain, and every system mail references the hosted Rocko mark at `<PUBLIC_URL>/email-mark.png` so Gmail/Outlook/Apple Mail can render it.

## Key Features

- **Waitlists** (`server/routes/waitlists.ts`): create → configure → publish a public page at `/w/:slug`. Templates: Focus, Studio, Classic, Split, Custom HTML. Per-page branding (logo, accent, theme, corners, typography), content sections, and configurable form fields.
- **Multi-page signup flows** (`shared/waitlist.ts`, `client/src/components/waitlist/Flow.tsx`): pages present copy and questions in sequence with Next/Back, progress and draft restore. Pages reference the shared form fields, so validation, CSV export and imports are unchanged.
- **Referrals**: every confirmed subscriber gets a referral link; confirmed referrals boost their effective position by `WAITLIST_REFERRAL_BOOST`.
- **Double opt-in**: confirmation and unsubscribe links are token-based and expire after `WAITLIST_CONFIRMATION_TTL_HOURS`.
- **Plans and limits**: `PLAN_LIMITS` in `shared/schema.ts`; waitlist count is enforced per plan, while waitlist members are unlimited on every plan (including Free).
- **Analytics and subscribers**: dashboard pages back onto the waitlist and subscriber APIs, including CSV export.
- Team projects with role-based access.
- Rate limiting on all public and auth endpoints.
- **Timestamps are emitted as UTC ISO 8601** (`...Z`) from the server. `server/db.ts` overrides pg type parsers (OID 1114 → append Z, 1184 → as-is) and pins each connection to `SET TIME ZONE 'UTC'`.

## Environment Variables

- `DATABASE_URL` — PostgreSQL connection string
- `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `NEON_STORAGE_BUCKET` — Neon Object Storage (S3-compatible) for uploaded avatars/logos (bucket: `uploads`)
- `SESSION_SECRET` — Express session secret
- `RESEND_API_KEY` — Resend transactional email API key (primary email provider)
- `RESEND_FROM_EMAIL`, `RESEND_FROM_NAME` — Resend sender details
- `WAITLISTS_MAIL_DOMAIN` — project mail domain (`askrocko.site` by default); set only to move project mail to another host
- `SYSTEM_FROM_EMAIL`, `SYSTEM_FROM_NAME` — account/security/team sender (defaults to `noreply@systems.askrocko.com`)
- `WAITLIST_FROM_EMAIL`, `WAITLIST_FROM_NAME` — fallback for project mail sent before a sender resolves (optional)
- `WAITIMO_EMAIL_LOGO_URL` — absolute https URL of an uploaded logo to use in system mail instead of the built-in mark (sent as a CID inline attachment)
- `ALLOW_AUTH`, `AUTH_ACCESS_REASON` — auth availability switch and optional public note
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Google sign-in/sign-up (optional); the authorized redirect URI is `<PUBLIC_URL>/api/auth/v2/google/callback`
- `PUBLIC_URL` — canonical origin used in emails, confirmation/referral links and webhook setup
- `STRIPE_SECRET_KEY` — Stripe billing (required for paid plans)
- `STRIPE_WEBHOOK_SECRET` — production Stripe webhook signing secret (required for plan sync)
- `STRIPE_WEBHOOK_SECRET_DEV` — development Stripe webhook signing secret (used when `NODE_ENV=development`)

## Database Schema

See `shared/schema.ts`. Key tables:
- `users` — auth, email verification, email change, password reset tokens
- `projects` / `project_members` — team organization and roles
- `waitlists` — one row per waitlist: name, slug, template, status (`draft` / `published` / `paused`), config JSON
- `waitlist_subscribers` — subscriber status, confirmation tokens, referral codes
- `communities` / `community_groups` — community surface per project; groups carry the feature list each tester cohort unlocks
- `audit_logs`, `user_sessions`, `admin_*` — internal ops and session tracking

## Important Notes

- Uploaded binaries (avatars, project logos) live in Neon Object Storage (S3-compatible); `server/blob-storage.ts` uploads/deletes and the public `GET /api/objects/<pathname>` route streams them back.
- `SafeUser` type omits all sensitive fields: password, tokens, expiry dates, reset tokens.
- Cards use `bg-background` (not `bg-white`) for dark mode compatibility.

## Running

```bash
npm run dev         # Start development server (Express + Vite on port 5000)
npm run db:migrate  # Apply migrations (never db:push --force against production)

```
