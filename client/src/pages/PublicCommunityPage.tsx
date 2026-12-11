import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CommunityPage } from "@/components/community/CommunityPage";
import { CommunityApplicationView } from "@/components/community/CommunityApplicationView";
import { PublicPageSpinner } from "@/components/PublicPageSpinner";
import {
  CommunityAccessError,
  CommunityPendingError,
  fetchPublishedCommunityData,
  normalizePublishedCommunityData,
} from "@/lib/community-api";
import { isAppHost } from "@/lib/custom-domains-api";
import { isLocalhost } from "@shared/host";
import {
  publicCommunityAuthPath,
  publicCommunityPath,
  workspaceSiteCommunityUrl,
} from "@shared/public-urls";
import { useCommunityMember } from "@/hooks/use-community-member";

/**
 * Public community page, deployed at /c/:slug. Renders the published
 * community from the API with its real members; unknown or unpublished
 * slugs show a not-found state, private boards ask for a member sign-in.
 * The tenant bundle renders it at the customer domain root by passing an
 * explicit slug.
 */
export default function PublicCommunityPage({
  slug: slugProp,
  workspaceSlug: workspaceSlugProp,
  initialData,
}: {
  slug?: string;
  workspaceSlug?: string;
  /** Payload from the custom-domain resolver, so the tenant page renders without refetching. */
  initialData?: unknown;
} = {}) {
  const params = useParams<{ workspaceSlug?: string; slug: string }>();
  const slug = slugProp ?? params.slug ?? "";
  const workspaceSlug = workspaceSlugProp ?? params.workspaceSlug ?? "";
  const [redirecting, setRedirecting] = useState(false);
  const queryClient = useQueryClient();
  const {
    data: memberSession,
    isLoading: memberLoading,
    refetch: refetchMember,
  } = useCommunityMember(slug, Boolean(slug));
  const pendingMember =
    memberSession?.kind === "member" && !memberSession.member;
  const memberApproved =
    memberSession?.kind === "member" && memberSession.member;
  // A tracker can stay open while the owner reviews the application. Poll the
  // session so approval moves the member to the board without a manual reload.
  const applicationUnderReview =
    pendingMember &&
    (memberSession.membership === null ||
      memberSession.membership.stage === "waitlist" ||
      memberSession.membership.stage === "applied");

  const seeded = useMemo(() => normalizePublishedCommunityData(initialData), [initialData]);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["community", workspaceSlug, slug],
    queryFn: () => fetchPublishedCommunityData(workspaceSlug, slug),
    enabled: Boolean(workspaceSlug && slug),
    initialData: seeded ?? undefined,
    // Branding, posts and insights are edited elsewhere in the same session;
    // always revalidate on mount/focus instead of serving a stale badge.
    staleTime: 0,
    // Scheduled changelog entries go live without a manual reload.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: (count, err) =>
      !(err instanceof CommunityAccessError || err instanceof CommunityPendingError) &&
      count < 2,
    retryDelay: (count) => Math.min(400 * 2 ** count, 1600),
  });

  // The board request was rejected while the application was pending, so it
  // must be re-run once the session flips to approved. Without this the page
  // would fall through to the "community isn't available" state.
  // A Collect-stage public board is open to the whole waitlist, including
  // applicants whose community membership is still under review.
  const waitlistBoard = data?.audience === "waitlist";

  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && memberApproved) {
      void queryClient.invalidateQueries({
        queryKey: ["community", workspaceSlug, slug],
      });
    }
    wasPendingRef.current = pendingMember;
  }, [memberApproved, pendingMember, queryClient, workspaceSlug, slug]);

  useEffect(() => {
    if (!applicationUnderReview) return;
    const timer = window.setInterval(() => void refetchMember(), 20_000);
    return () => window.clearInterval(timer);
  }, [applicationUnderReview, refetchMember]);

  // Public pages are canonical on the workspace site (or its connected custom
  // domain), never on the app host with the workspace slug in the path.
  useEffect(() => {
    if (!data || !workspaceSlug) return;
    const host = window.location.hostname.toLowerCase();
    if (!isAppHost(host) || isLocalhost(host)) return;
    const customDomain = data.community.config.customDomain?.trim().toLowerCase();
    const target = customDomain
      ? `https://${customDomain}${publicCommunityPath(slug)}`
      : workspaceSiteCommunityUrl(workspaceSlug, slug);
    setRedirecting(true);
    window.location.replace(`${target}${window.location.search}`);
  }, [data, slug, workspaceSlug]);

  useEffect(() => {
    if (!data) return;
    const { config } = data.community;
    document.title = data.hideBranding ? config.name : `Rocko | ${config.name}`;
    let description = document.querySelector('meta[name="description"]');
    if (!description) {
      description = document.createElement("meta");
      description.setAttribute("name", "description");
      document.head.appendChild(description);
    }
    description.setAttribute("content", config.tagline);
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
    ogDescription.setAttribute("content", config.tagline);
    let robots = document.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement("meta");
      robots.setAttribute("name", "robots");
      document.head.appendChild(robots);
    }
    // Only a Live-stage public board is indexed. A Collect-stage public board
    // is waitlist-only, and private boards stay out of search entirely.
    robots.setAttribute(
      "content",
      data.audience === "public" ? "index, follow" : "noindex, nofollow",
    );
    return () => {
      document.title = "Rocko | Waitlists that grow";
    };
  }, [data]);

  // Just approved: the tracker closes before the board refetch resolves, so
  // hold the loading state instead of flashing the "not available" state.
  const awaitingApprovedBoard =
    memberApproved && !data && error instanceof CommunityPendingError;
  // A private board sends visitors to the member sign-in, never back to the
  // waitlist or a dead end.
  const memberAuthRequired = error instanceof CommunityAccessError;

  useEffect(() => {
    if (!memberAuthRequired) return;
    const next = `${publicCommunityPath(slug)}${window.location.search}`;
    window.location.replace(
      `${publicCommunityAuthPath(slug)}?next=${encodeURIComponent(next)}`,
    );
  }, [memberAuthRequired, slug]);

  if (
    memberLoading ||
    isLoading ||
    redirecting ||
    awaitingApprovedBoard ||
    memberAuthRequired
  ) {
    return <PublicPageSpinner label="Loading community…" />;
  }

  // An applicant waiting for review or launch normally sees only the tracker.
  // On a Collect-stage public board the whole waitlist can read the board.
  if (pendingMember && !waitlistBoard) {
    return <CommunityApplicationView session={memberSession} slug={slug} />;
  }

  if (!data) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-2 bg-background px-6 text-center">
        <h1 className="text-[18px] font-medium tracking-[-0.01em] text-foreground">
          This community isn't available
        </h1>
        <p className="max-w-[40ch] text-[13px] leading-relaxed text-fg-muted">
          The link may have changed, or the community has not been published yet.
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

  // Approved members still get the application experience before launch:
  // position, referral link and company updates instead of a read-only board.
  if (
    memberSession?.kind === "member" &&
    memberSession.member &&
    data &&
    !data.community.launchedAt
  ) {
    return (
      <CommunityApplicationView
        session={memberSession}
        slug={slug}
        config={data.community.config}
        posts={data.posts}
      />
    );
  }

  return (
    <div className="h-dvh overflow-y-auto bg-background">
      <CommunityPage
        config={data.community.config}
        slug={slug}
        workspaceSlug={workspaceSlug}
        launchedAt={data.community.launchedAt}
        audience={data.audience}
        membersData={data.members}
        memberCount={data.stats.memberCount}
        referralCount={data.stats.referrals}
        changelogData={data.changelog}
        roadmapData={data.roadmap}
        postsData={data.posts}
        announcementsData={data.announcements}
        changelogTagColors={data.changelogTagColors}
        hideBranding={data.hideBranding}
      />
    </div>
  );
}
