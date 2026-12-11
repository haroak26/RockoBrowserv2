import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { resolveCustomDomainHost, type ResolvedDomain } from "@/lib/custom-domains-api";
import { PublicPageSpinner } from "@/components/PublicPageSpinner";
import type { PublicWaitlist } from "@/pages/PublicWaitlistPage";
import { Toaster } from "@/components/ui/toaster";

const PublicWaitlistPage = lazy(() => import("@/pages/PublicWaitlistPage"));
const PublicCommunityPage = lazy(() => import("@/pages/PublicCommunityPage"));
const PublicBoardPage = lazy(() => import("@/pages/PublicBoardPage"));
const PublicBoardsPage = lazy(() => import("@/pages/PublicBoardsPage"));
const WaitlistConfirmedPage = lazy(() => import("@/pages/WaitlistConfirmedPage"));
const UnsubscribePage = lazy(() => import("@/pages/UnsubscribePage"));
const MemberAuthPage = lazy(() => import("@/pages/MemberAuthPage"));

/**
 * Tenant bundle root.
 *
 * Customer custom domains and free `<workspace>.askrocko.site` addresses are
 * served by their own Cloudflare Pages projects (waitimo-custom-domain and
 * waitimo-site) with this bundle only. It resolves the hostname to the
 * customer's waitlist, community or workspace site and renders the
 * public/member surface. The app itself, marketing, auth, dashboard, admin,
 * is not part of this bundle and must never be reachable from a tenant host.
 */

function CenteredMessage({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-2 bg-background px-6 text-center">
      <h1 className="text-[18px] font-medium tracking-[-0.01em] text-foreground">{title}</h1>
      <p className="max-w-[42ch] text-[13px] leading-relaxed text-fg-muted">{description}</p>
    </div>
  );
}

function TenantLoading() {
  return <PublicPageSpinner label="Loading this site…" />;
}

function TenantNotFound() {
  return (
    <CenteredMessage
      title="Page not found"
      description="The page you're looking for doesn't exist on this site."
    />
  );
}

function TenantUnavailable() {
  return (
    <CenteredMessage
      title="This site isn't available"
      description="This domain isn't connected to a published page yet."
    />
  );
}

const TENANT_NOINDEX_PREFIXES = [
  "/auth",
  "/member/",
  "/portal",
  "/unsubscribe",
  "/community/auth",
];

function upsertMeta(attribute: "name" | "property", key: string, content: string): void {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, key);
    document.head.appendChild(tag);
  }
  tag.content = content;
}

function upsertCanonical(href: string): void {
  let tag = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!tag) {
    tag = document.createElement("link");
    tag.rel = "canonical";
    document.head.appendChild(tag);
  }
  tag.href = href;
}

function TenantSeo({ domain }: { domain: ResolvedDomain }) {
  const [pathname] = useLocation();

  useEffect(() => {
    const utilityPath =
      TENANT_NOINDEX_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix)) ||
      /^\/w\/[^/]+\/confirmed$/.test(pathname) ||
      /^\/c\/[^/]+\/auth$/.test(pathname);
    const payload = domain.payload as
      | { audience?: string; community?: { config?: { visibility?: string } } }
      | undefined;
    const nonPublicCommunity =
      payload?.audience
        ? payload.audience !== "public"
        : (domain.type === "community" ||
            (domain.type === "site" && domain.site?.rootType === "community")) &&
          (!payload?.community || payload.community.config?.visibility === "private");
    const noindex = utilityPath || !domain.published || nonPublicCommunity;

    const origin = window.location.origin;
    const canonical = `${origin}${pathname}${window.location.search}`;
    const title =
      domain.type === "community"
        ? `${domain.name} | Community`
        : domain.type === "site"
          ? `${domain.name} | Waitlist`
          : `${domain.name} | Join the waitlist`;
    const description =
      domain.type === "community"
        ? `Join ${domain.name}, follow updates and take part in the community.`
        : `Join the waitlist for ${domain.name} and get early access.`;

    document.title = title;
    upsertMeta("name", "description", description);
    upsertMeta("name", "robots", noindex ? "noindex, nofollow" : "index, follow");
    upsertMeta("property", "og:title", title);
    upsertMeta("property", "og:description", description);
    upsertMeta("property", "og:url", canonical);
    upsertMeta("property", "og:type", "website");
    upsertMeta("name", "twitter:card", "summary");
    upsertMeta("name", "twitter:title", title);
    upsertMeta("name", "twitter:description", description);
    upsertCanonical(canonical);

    let jsonLd = document.getElementById("tenant-jsonld");
    if (!jsonLd) {
      jsonLd = document.createElement("script");
      jsonLd.id = "tenant-jsonld";
      (jsonLd as HTMLScriptElement).type = "application/ld+json";
      document.head.appendChild(jsonLd);
    }
    jsonLd.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: title,
      description,
      url: canonical,
    });
  }, [domain, pathname]);

  return null;
}

/** Routes available on a customer domain, scoped to the resolved target. */
function TenantRoutes({ domain }: { domain: ResolvedDomain }) {
  const isSite = domain.type === "site";
  const isCommunity = domain.type === "community";
  const site = domain.site;
  const communitySlug = isSite ? site?.community?.slug ?? null : null;
  const rootType = isSite ? site?.rootType ?? null : isCommunity ? "community" : "waitlist";
  const rootSlug = isSite ? site?.rootSlug ?? null : domain.slug;

  const routes: ReactNode[] = [
    <Route key="root" path="/">
      {isSite ? (
        // A workspace with a community roots at member sign-in until the
        // community itself owns the root, never at an arbitrary waitlist.
        site?.community && rootType !== "community" ? (
          <Redirect to="/auth" />
        ) : !domain.published || !rootType || !rootSlug ? (
          <TenantUnavailable />
        ) : rootType === "community" ? (
          <PublicCommunityPage
            slug={rootSlug ?? undefined}
            workspaceSlug={domain.workspaceSlug}
            initialData={domain.payload}
          />
        ) : (
          // Waitlist-only workspace sites keep the canonical /w/:slug URL.
          <Redirect to={`/w/${rootSlug}`} />
        )
      ) : rootType === "community" ? (
        <PublicCommunityPage
          slug={rootSlug ?? undefined}
          workspaceSlug={domain.workspaceSlug}
          initialData={domain.payload}
        />
      ) : (
        <PublicWaitlistPage
          slug={rootSlug ?? undefined}
          workspaceSlug={domain.workspaceSlug}
          initialData={domain.payload as PublicWaitlist}
        />
      )}
    </Route>,
  ];

  if (isCommunity || isSite) {
    routes.push(
      <Route key="boards" path="/boards">
        {() => <PublicBoardsPage workspaceSlug={domain.workspaceSlug} />}
      </Route>,
      <Route key="board" path="/b/:slug">
        {() => <PublicBoardPage workspaceSlug={domain.workspaceSlug} />}
      </Route>,
      <Route key="community" path="/c/:slug">
        {({ slug }) => (
          <PublicCommunityPage
            workspaceSlug={domain.workspaceSlug}
            initialData={
              !isSite ||
              (site?.rootType === "community" && site.rootSlug === slug)
                ? domain.payload
                : undefined
            }
          />
        )}
      </Route>,
    );
  }

  if (!isCommunity || isSite) {
    routes.push(
      <Route key="confirmed" path="/w/:slug/confirmed">
        <WaitlistConfirmedPage workspaceSlug={domain.workspaceSlug} />
      </Route>,
      <Route key="waitlist" path="/w/:slug">
        {({ slug }) => (
          <PublicWaitlistPage
            workspaceSlug={domain.workspaceSlug}
            initialData={
              !isSite || (site?.rootType === "waitlist" && site.rootSlug === slug)
                ? (domain.payload as PublicWaitlist)
                : undefined
            }
          />
        )}
      </Route>,
    );
  }

  if (isSite) {
    routes.push(
      // API-generated links keep the workspace slug in the path. Accept those
      // on the workspace's own host too, without bouncing the browser.
      <Route key="site-legacy-confirmed" path="/:workspaceSlug/w/:slug/confirmed">
        <WaitlistConfirmedPage workspaceSlug={domain.workspaceSlug} />
      </Route>,
      <Route key="site-legacy-waitlist" path="/:workspaceSlug/w/:slug">
        <PublicWaitlistPage workspaceSlug={domain.workspaceSlug} />
      </Route>,
      <Route key="site-legacy-member-auth" path="/:workspaceSlug/c/:slug/auth">
        <MemberAuthPage workspaceSlug={domain.workspaceSlug} />
      </Route>,
      <Route key="site-legacy-community" path="/:workspaceSlug/c/:slug">
        <PublicCommunityPage workspaceSlug={domain.workspaceSlug} />
      </Route>,
    );
  }

  routes.push(
    <Route key="unsubscribe" path="/unsubscribe" component={UnsubscribePage} />,
    <Route key="member-auth" path="/auth">
      <MemberAuthPage
        slug={isSite ? communitySlug ?? undefined : domain.type === "community" ? domain.slug : undefined}
        workspaceSlug={domain.workspaceSlug}
      />
    </Route>,
    <Route key="member-auth-slug" path="/c/:slug/auth">
      <MemberAuthPage workspaceSlug={domain.workspaceSlug} />
    </Route>,
    // Old portal links land on this domain's own sign-in page.
    <Route key="member-portal-auth" path="/member/portal/auth">
      <Redirect to="/auth" />
    </Route>,
    <Route key="member-portal-login" path="/member/portal/login">
      <Redirect to="/auth" />
    </Route>,
    <Route key="member-portal" path="/member/portal">
      <Redirect to="/auth" />
    </Route>,
    <Route key="legacy-member-auth" path="/community/auth">
      <Redirect to="/auth" />
    </Route>,
    <Route key="portal-login" path="/portal/login">
      <Redirect to="/auth" />
    </Route>,
    <Route key="portal" path="/portal">
      <Redirect to="/auth" />
    </Route>,
    <Route key="not-found" component={TenantNotFound} />,
  );

  return <Switch>{routes}</Switch>;
}

export default function TenantApp() {
  const host = typeof window === "undefined" ? "" : window.location.hostname;
  const { data, isLoading } = useQuery<ResolvedDomain | null>({
    queryKey: ["tenant-domain", host],
    queryFn: () => resolveCustomDomainHost(host),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  useEffect(() => {
    if (!data && !isLoading) document.title = "This site isn't available";
  }, [data, isLoading]);

  if (isLoading) return <TenantLoading />;
  if (!data) return <TenantUnavailable />;
  return (
    <>
      <TenantSeo domain={data} />
      <Suspense fallback={<TenantLoading />}>
        <TenantRoutes domain={data} />
      </Suspense>
      <Toaster />
    </>
  );
}
