import { useEffect, useMemo, useState } from "react";
import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { WaitlistRenderer } from "@/components/waitlist/Renderer";
import { PublicPageSpinner } from "@/components/PublicPageSpinner";
import type { WaitlistAnnouncement } from "@/components/waitlist/shared";
import { isAppHost } from "@/lib/custom-domains-api";
import { isLocalhost } from "@shared/host";
import {
  workspaceSiteWaitlistConfirmedUrl,
  workspaceSiteWaitlistUrl,
} from "@shared/public-urls";
import {
  normalizeWaitlistConfig,
  normalizeWaitlistTemplate,
  waitlistSignupState,
  type WaitlistSignupState,
} from "@shared/waitlist";

export type PublicWaitlist = {
  slug: string;
  workspaceSlug: string;
  name: string;
  status: string;
  template: string;
  config: unknown;
  subscriberCount: number;
  /** Newest confirmed members for the avatar stack (max three). */
  recentMembers?: { name: string | null; initials: string; avatarUrl: string | null }[];
  acceptingSignups?: boolean;
  full?: boolean;
  cap?: number | null;
  announcements?: WaitlistAnnouncement[];
  /** Project lifecycle. Waitlists keep collecting signups in both stages. */
  stage?: "collect" | "live";
  graduatedAt?: string | null;
  /** Retained for older clients; the live page no longer swaps the form. */
  productUrl?: string | null;
  /** Retained for older clients; the live page no longer adds a community CTA. */
  communitySlug?: string | null;
  /** Paid plans remove the Rocko attribution. */
  hideBranding?: boolean;
};

/**
 * Public waitlist page, deployed at /w/:slug. Renders one of the templates
 * full-bleed; no app chrome. The tenant bundle renders it at the customer
 * domain root by passing an explicit slug.
 */
export default function PublicWaitlistPage({
  slug: slugProp,
  workspaceSlug: workspaceSlugProp,
  initialData,
}: {
  slug?: string;
  workspaceSlug?: string;
  /** Payload from the custom-domain resolver, so the tenant page renders without refetching. */
  initialData?: PublicWaitlist | null;
} = {}) {
  const params = useParams<{ workspaceSlug?: string; slug: string }>();
  const slug = slugProp ?? params.slug ?? "";
  const workspaceSlug = workspaceSlugProp ?? params.workspaceSlug ?? "";
  const [redirecting, setRedirecting] = useState(false);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<PublicWaitlist>({
    queryKey: [`/api/public/workspaces/${workspaceSlug}/waitlists/${slug}`],
    queryFn: async () => {
      const res = await fetch(
        `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/waitlists/${encodeURIComponent(slug)}`,
        { credentials: "omit", cache: "no-store" },
      );
      if (res.ok) return res.json();
      if (res.status !== 404) throw new Error("unreachable");

      // Legacy links and renamed workspaces can carry a stale workspace slug.
      // Resolve by waitlist slug once; the API redirects to the canonical
      // workspace path when the slug is unique, then we repair the address bar.
      const legacy = await fetch(
        `/api/public/waitlists/${encodeURIComponent(slug)}?resolve=${Date.now()}`,
        { credentials: "omit", cache: "no-store" },
      );
      if (legacy.ok) {
        const data = await legacy.json();
        if (data?.workspaceSlug && data.workspaceSlug !== workspaceSlug) {
          window.location.replace(
            `${workspaceSiteWaitlistUrl(data.workspaceSlug, data.slug ?? slug)}${window.location.search}`,
          );
        }
        return data;
      }
      throw new Error("not-found");
    },
    enabled: Boolean(slug && workspaceSlug),
    initialData: initialData ?? undefined,
    staleTime: 60_000,
    // A page that was just published can 404 once while the write propagates.
    // Retry both not-found and transport failures before showing the dead end.
    retry: (count) => count < 2,
    retryDelay: (count) => Math.min(400 * 2 ** count, 1600),
  });

  const config = useMemo(() => {
    if (!data) return null;
    return normalizeWaitlistConfig(data.config, normalizeWaitlistTemplate(data.template), data.name);
  }, [data]);

  const signupState: WaitlistSignupState = useMemo(() => {
    if (!data) return "open";
    // The server tells the truth when it can; fall back to the raw fields.
    if (typeof data.full === "boolean") {
      if (data.status === "draft") return "draft";
      if (data.status === "closed") return "closed";
      if (data.status === "paused") return "paused";
      return data.full ? "full" : "open";
    }
    return waitlistSignupState(data.status, data.subscriberCount, data.cap ?? null);
  }, [data]);

  // Public pages are canonical on the workspace site (or its connected custom
  // domain), preserving confirmation paths and referral codes.
  useEffect(() => {
    if (!config) return;
    const host = window.location.hostname.toLowerCase();
    if (!isAppHost(host) || isLocalhost(host)) return;
    const workspace = data?.workspaceSlug ?? workspaceSlug;
    if (!workspace) return;
    const customDomain = config.customDomain?.trim().toLowerCase();
    const confirmed = window.location.pathname.endsWith("/confirmed");
    const target = customDomain
      ? `https://${customDomain}/w/${encodeURIComponent(slug)}${
          confirmed ? "/confirmed" : ""
        }`
      : `${
          confirmed
            ? workspaceSiteWaitlistConfirmedUrl(workspace, slug)
            : workspaceSiteWaitlistUrl(workspace, slug)
        }`;
    setRedirecting(true);
    window.location.replace(`${target}${window.location.search}`);
  }, [config, data?.workspaceSlug, slug, workspaceSlug]);

  useEffect(() => {
    if (!config) return;
    const brand = config.brand.name || data?.name || "Waitlist";
    document.title = data?.hideBranding ? brand : `Rocko | ${brand}`;
    let description = document.querySelector('meta[name="description"]');
    if (!description) {
      description = document.createElement("meta");
      description.setAttribute("name", "description");
      document.head.appendChild(description);
    }
    description.setAttribute("content", config.content.subheadline);
    let ogTitle = document.querySelector('meta[property="og:title"]');
    if (!ogTitle) {
      ogTitle = document.createElement("meta");
      ogTitle.setAttribute("property", "og:title");
      document.head.appendChild(ogTitle);
    }
    ogTitle.setAttribute("content", document.title);
    let ogDescription = document.querySelector('meta[property="og:description"]');
    if (!ogDescription) {
      ogDescription = document.createElement("meta");
      ogDescription.setAttribute("property", "og:description");
      document.head.appendChild(ogDescription);
    }
    ogDescription.setAttribute("content", config.content.subheadline);
    return () => {
      document.title = "Rocko | Waitlists that grow";
    };
  }, [config, data?.name, data?.hideBranding]);

  if (isLoading || redirecting) {
    return <PublicPageSpinner label="Loading waitlist…" />;
  }

  if (isError || !config) {
    const unreachable = error instanceof Error && error.message === "unreachable";
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-2 bg-background px-6 text-center">
        <h1 className="text-[18px] font-medium tracking-[-0.01em] text-foreground">
          {unreachable ? "We couldn't load this waitlist" : "This waitlist isn't available"}
        </h1>
        <p className="max-w-[40ch] text-[13px] leading-relaxed text-fg-muted">
          {unreachable
            ? "The page is published, but the request failed. Check your connection and try again."
            : "The link may have changed, or the page has not been published yet."}
        </p>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="mt-2 inline-flex h-8 items-center rounded-full border border-[hsl(var(--border))] px-3.5 text-[12.5px] font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-60"
        >
          {isFetching ? "Trying again…" : "Try again"}
        </button>
      </div>
    );
  }

  return (
    <div className="h-dvh overflow-y-auto bg-background">
      <WaitlistRenderer
        config={config}
        slug={slug}
        workspaceSlug={workspaceSlug}
        count={data?.subscriberCount ?? 0}
        recentMembers={data?.recentMembers ?? []}
        signupState={signupState}
        announcements={data?.announcements ?? []}
        hideBranding={data?.hideBranding ?? false}
      />
    </div>
  );
}
