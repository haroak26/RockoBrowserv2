# Waitimo SEO Fixes

Implemented the SEO fixes in the working tree. Current production already had strong foundations (WebSite JSON-LD, canonical, sitemap, robots, valid favicons), so the changes target the actual inconsistencies rather than rebuilding the SEO system.

## Files changed

- `shared/seo.ts`
  - Homepage title is now `Waitimo — The Early-Access Platform for Product Launches`.
  - Brand-first, unique titles for About, Features, Pricing, Docs, Changelog, Roadmap, Contact, Privacy, Terms, Subprocessors and AI pages.
  - Removed `waitimo.com` from `WebSite` alternate names so it cannot compete with "Waitimo" as the site name.
  - `/devbase` is noindexed; `/devbase/home` is the indexable/canonical board URL. Legacy `/stack/*` URLs are noindexed and canonicalised to `/devbase/*`.
  - WaitBase tabs now get their own titles instead of the generic "Launch Details" title.
  - Bumped `SITE_UPDATED` to `2026-11-03`.
- `shared/seo-html.ts`
  - Injects `og:site_name: Waitimo` on every indexable route.
  - Only advertises Markdown alternates when a Markdown page actually exists.
  - Adds readable no-JS fallback content to generic public routes.
- `client/index.html`
  - Homepage title, description, OG and Twitter metadata now match `shared/seo.ts`.
  - Removed the obsolete keywords meta tag.
- `client/src/components/SeoManager.tsx`
  - Keeps `og:site_name` and Markdown alternates correct during client-side navigation.
- `client/src/pages/Landing.tsx`
  - H1 now includes the brand: "Launch early access with Waitimo."
- `client/src/pages/Roadmap.tsx`
  - H1 is now "The Waitimo roadmap."
- `client/src/components/Layout.tsx`
  - Added Roadmap to the main navigation.
  - Footer/mobile anchor text changed to "Product roadmap"; "About Waitimo" remains descriptive.
- `client/src/pages/LaunchDetails.tsx`
  - Individual launch pages now update title and social metadata from the real launch title/description.
- `client/public/sitemap.xml`
  - Replaced the redirecting `/devbase` entry with canonical `/devbase/home`.
  - Updated lastmod dates.
- `client/public/llms.txt`, `client/public/site.webmanifest`, `shared/agent-content.ts`
  - Aligned product descriptions with "early-access platform for product launches."
  - Removed Waitomo from the About meta description while keeping the intentional disambiguation section.
- `server/tests/html-inject.test.ts`, `server/tests/agent-content.test.ts`
  - Added checks for one valid homepage `WebSite` object, exact name/URL, no domain in alternate names, unique brand-first titles, stack tab titles, sitemap/canonical correctness and a 48px+ square favicon.

## Verification

- `npm run check` passes.
- `npm run build` passes.
- 48 relevant SEO/agent/host tests pass.
- Live production checks: homepage returns 200, canonical is `https://waitimo.com/`, sitemap and robots return 200, favicons return 200, and `http://`, `www`, and `.co.uk` variants redirect to `https://waitimo.com/`.

## Remaining limitations and external actions

1. **Google site name and sitelinks are algorithmic** — implementation improves the signals but cannot force the displayed name. After deploy:
   - validate the homepage schema at `https://validator.schema.org/`
   - verify the domain in Google Search Console
   - run a live URL test on `/`
   - request indexing for `/`, `/about` and `/roadmap`
   - resubmit `https://waitimo.com/sitemap.xml`
2. **Cloudflare injects managed robots.txt content** above the repository file. It currently allows Google Search, but differs from the repo. Disable Cloudflare "Managed robots.txt" if you want the repository version served verbatim.
3. **Unknown SPA paths still return HTTP 200 with `noindex`** (soft 404). A true 404 would require an edge/server route manifest or SSR. The current noindex prevents these pages entering Google.
4. `http://www.waitimo.com` currently takes two redirects (HTTP→HTTPS, then www→apex). Collapsing that requires a Cloudflare redirect rule rather than application code.
5. Changes must be deployed before Google can recrawl the updated metadata.

## 2026-11-05 follow-up

- `/ai` is now `noindex, nofollow` and removed from `client/public/sitemap.xml`. It is a
  citation sheet for AI systems, not a human landing page, and ranking in Google means it
  can displace `/about` or the homepage on brand queries. It stays linked in the footer,
  `llms.txt`, `agent.json`, `llms-full.txt` and the `/ai.md` alternate, so agents can still
  fetch and cite it. Google will drop it after recrawl; use the Search Console removals tool
  if it needs to disappear sooner.

## 2026-11-04 follow-up

- `client/public/llms.txt` now points at the canonical `https://waitimo.com/devbase/home` instead of the WaitBase host.
- `client/src/pages/AiInfo.tsx` now renders the same three FAQs that its `FAQPage` schema describes, so the structured data matches the visible page.
- WaitBase-host metadata, tenant client-side metadata and legacy `/w`/`/c` noindexing remain as documented above; the dynamic sitemap and server-side draft/private indexing decisions are still open in `docs/launch-readiness-audit.md`.
- Waitimo main-app WaitBase URLs moved from `/stack/*` to `/devbase/*`; `/stack/*` and the Remix-era `/launchboard`/`/waitline` paths redirect.
