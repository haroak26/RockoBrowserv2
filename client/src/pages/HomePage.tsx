import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, Copy, Globe, ListChecks, Minus, Plus, Share2, Users } from "lucide-react";
import { usePlan, useUser } from "@/hooks/use-user";
import { useProject } from "@/contexts/project-context";
import { publicWaitlistPath, workspaceSiteWaitlistUrl } from "@shared/public-urls";
import { defaultAvatarUrl } from "@shared/avatar";
import { Button } from "@/components/button";
import { TextButton } from "@/components/text-button";
import { cn } from "@/lib/utils";
import { ListSkeleton, StatCard } from "@/components/ds";
import { DelayedFallback } from "@/components/DelayedFallback";
import { CreateWaitlistPopup } from "@/components/CreateWaitlistPopup";
import { recentPageRoute } from "@/hooks/use-recent-pages";
import { fetchOwnerFeedback } from "@/lib/feedback-api";
import { FEATURE_FLAGS, useFeatureFlag } from "@/lib/feature-flags";

type WaitlistRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  subscriberCount: number;
  pendingCount: number;
};

type RecentMember = {
  id: string;
  email: string;
  name: string | null;
  status: string;
  position: number;
  createdAt: string;
  waitlistName: string;
  waitlistSlug: string;
  waitlistId: string;
};

type VisitedPage = {
  path: string;
  label: string;
  visitedAt: string;
};

type WaitlistStatsPoint = {
  day: string;
  subscribers: number;
  referred: number;
  waitlists: number;
};

type WaitlistStats = {
  waitlists: { total: number; published: number };
  series?: WaitlistStatsPoint[];
  recent?: RecentMember[];
  subscribers: {
    total: number;
    confirmed: number;
    pending: number;
    last7Days: number;
    referred: number;
    inReview: number;
    members: number;
    declined: number;
  };
};

function memberInitials(member: RecentMember): string {
  const source = (member.name || member.email).trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return source[0]?.toUpperCase() ?? "?";
}

function memberJoinDate(member: RecentMember): string {
  const date = new Date(member.createdAt);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Home columns share one shell: a header with a floating divider under it,
    then a fixed-height list holding exactly five rows so the three columns
    stay the same height whatever the data. Rows sit edge to edge, hover
    fills the full row, no card outline, no gutter. */
const HOME_ROWS = 5;
const HOME_ROW_H = 64;
const HOME_CARD_H = HOME_ROWS * HOME_ROW_H;

function HomeColumn({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex w-full flex-col">
      <header className="flex h-[32px] shrink-0 items-center justify-between gap-2">
        <h2 className="truncate font-sans text-[14px] font-medium leading-tight text-foreground">
          {title}
        </h2>
        {action && <div className="flex shrink-0 items-center">{action}</div>}
      </header>
      <div className="mt-1.5 h-px w-full shrink-0 bg-[hsl(var(--card-divider))]" />
      <div
        className="flex flex-col divide-y divide-[hsl(var(--card-divider))]"
        style={{ height: HOME_CARD_H }}
      >
        {children}
      </div>
    </section>
  );
}

/** Centered loading / empty state that fills the fixed column height. */
function HomeColumnState({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
      {children}
    </div>
  );
}

/** One row: fixed height, hover fills edge to edge, tappable body, trailing
    slot outside the link so interactive trailers (like the open-page icon)
    stay valid. */
function HomeRow({
  href,
  leading,
  title,
  subtitle,
  trailing,
}: {
  href: string;
  leading?: ReactNode;
  title: ReactNode;
  subtitle: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div
      className="group flex shrink-0 items-center transition-colors hover:bg-surface-hover/50"
      style={{ height: HOME_ROW_H }}
    >
      <Link href={href} className="flex min-w-0 flex-1 items-center gap-3 px-1 py-2 no-underline">
        {leading}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium leading-tight text-fg-strong">
            {title}
          </span>
          <span className="mt-1 block truncate text-[12px] font-[450] leading-tight text-fg-warm">
            {subtitle}
          </span>
        </span>
      </Link>
      {trailing && <span className="flex shrink-0 items-center gap-1.5 pr-1">{trailing}</span>}
    </div>
  );
}

function SetupChecklist({
  workspaceId,
  hasPublishedWaitlist,
  shareUrl,
  hasMembers,
  hasFeedback,
  hasReferral,
  hasBrand,
  isLive,
  domainConnected,
  canUseCustomDomain,
  onPublish,
}: {
  workspaceId: string;
  hasPublishedWaitlist: boolean;
  shareUrl: string | null;
  hasMembers: boolean;
  hasFeedback: boolean;
  hasReferral: boolean;
  hasBrand: boolean;
  isLive: boolean;
  domainConnected: boolean;
  canUseCustomDomain: boolean;
  onPublish: () => void;
}) {
  const [, navigate] = useLocation();
  const collapsedKey = `waitimo:setup-collapsed:${workspaceId}`;
  const shareKey = `waitimo:setup-shared:${workspaceId}`;
  const readFlag = (key: string) => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  };
  const [collapsed, setCollapsed] = useState(() => readFlag(collapsedKey));
  const [shared, setShared] = useState(() => readFlag(shareKey));
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodyHeight, setBodyHeight] = useState<number>();

  useLayoutEffect(() => {
    setCollapsed(readFlag(collapsedKey));
    setShared(readFlag(shareKey));
  }, [collapsedKey, shareKey]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => setBodyHeight(body.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(collapsedKey, next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const copyLink = async () => {
    if (!shareUrl) {
      onPublish();
      return;
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShared(true);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      try {
        localStorage.setItem(shareKey, "1");
      } catch {}
    } catch {
      navigate("/workspaces/waitlists");
    }
  };

  const steps = [
    {
      id: "brand",
      label: "Add your logo and colours",
      hint: "Make the page feel like you.",
      done: hasBrand,
      action: () => navigate("/workspaces/configure/brand"),
    },
    {
      id: "first-member",
      label: "Get your first member",
      hint: "A confirmed signup closes the first step.",
      done: hasMembers,
      action: () => void copyLink(),
    },
    {
      id: "publish",
      label: "Publish your waitlist",
      hint: "Get one page live.",
      done: hasPublishedWaitlist,
      action: onPublish,
    },
    {
      id: "first-feedback",
      label: "Receive your first feedback",
      hint: "A member posts on the board.",
      done: hasFeedback,
      action: () => navigate("/boards/feedback"),
    },
    {
      id: "share",
      label: "Copy and share the link",
      hint: "Send it to your first users.",
      done: shared,
      action: () => void copyLink(),
      copy: true,
    },
    {
      id: "first-referral",
      label: "Earn your first referral",
      hint: "A member brings the next one.",
      done: hasReferral,
      action: () => void copyLink(),
    },
    ...(canUseCustomDomain
      ? [
          {
            id: "domain",
            label: "Connect a custom domain",
            hint: "Use your own domain.",
            done: domainConnected,
            action: () => navigate("/workspaces/configure/domain"),
          },
        ]
      : []),
  ];

  const doneCount = steps.filter((step) => step.done).length;

  return (
    <section className="mb-6">
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        aria-controls="home-checklist-body"
        title={collapsed ? "Expand checklist" : "Collapse checklist"}
        className={cn(
          "group/header flex w-full items-center justify-between gap-3 bg-brand px-3 py-3 text-left text-brand-foreground transition-[border-radius] duration-150 ease-spring motion-reduce:transition-none",
          collapsed ? "rounded-xl delay-150" : "rounded-t-xl delay-0",
        )}
      >
        <div className="min-w-0">
          <span className="block truncate text-[13px] font-medium leading-tight text-brand-foreground">
            Your Checklist
          </span>
          <p className="mt-0.5 text-[11px] font-[450] leading-tight text-brand-foreground/70">
            {doneCount} of {steps.length} complete
          </p>
        </div>
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-brand-foreground transition-colors group-hover/header:bg-white/10"
        >
          <span className="relative flex h-[15px] w-[15px] items-center justify-center">
            <Minus
              size={15}
              className={cn(
                "absolute transition-all duration-200 ease-spring motion-reduce:transition-none",
                collapsed ? "rotate-90 scale-75 opacity-0" : "rotate-0 scale-100 opacity-100",
              )}
            />
            <Plus
              size={15}
              className={cn(
                "absolute transition-all duration-200 ease-spring motion-reduce:transition-none",
                collapsed ? "rotate-0 scale-100 opacity-100" : "-rotate-90 scale-75 opacity-0",
              )}
            />
          </span>
        </span>
      </button>

      <div
        id="home-checklist-body"
        className="overflow-hidden transition-[height] duration-300 ease-spring motion-reduce:transition-none"
        style={{ height: collapsed ? 0 : bodyHeight }}
      >
        <div ref={bodyRef} className="rounded-b-xl border border-border bg-card px-3 py-1.5">
          <div className="grid gap-x-3 gap-y-1 sm:grid-cols-2">
            {steps.map((step) => (
              <button
                key={step.id}
                type="button"
                onClick={() => {
                  if (!step.done) step.action();
                }}
                className={cn(
                  "group -mx-1.5 flex items-center gap-2.5 rounded-lg px-1.5 py-2 text-left transition-colors",
                  step.done ? "cursor-default" : "hover:bg-surface-hover/60",
                )}
              >
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                    step.done
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border-strong bg-background text-fg-faint",
                  )}
                >
                  {step.done ? (
                    <Check
                      size={12}
                      strokeWidth={2.75}
                      className="translate-y-[0.5px]"
                    />
                  ) : (
                    <span className="h-1 w-1 rounded-full bg-current" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block truncate text-[12px] font-medium leading-tight",
                      step.done
                        ? "text-fg-muted line-through decoration-fg-faint/60"
                        : "text-foreground",
                    )}
                  >
                    {step.label}
                  </span>
                  <span className="mt-0.5 block text-[10.5px] leading-snug text-fg-faint">
                    {step.hint}
                  </span>
                </span>
                {step.copy ? (
                  <span className="mr-2 shrink-0 text-fg-faint transition-colors group-hover:text-foreground">
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                  </span>
                ) : (
                  !step.done && (
                    <ChevronRight
                      size={13}
                      className="mr-1 shrink-0 text-fg-faint opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100"
                    />
                  )
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function HomePage({ generatedAvatars = false }: { generatedAvatars?: boolean }) {
  const { data: user } = useUser();
  const [, navigate] = useLocation();
  const { activeProjectId, activeProject } = useProject();
  const { data: planInfo } = usePlan(activeProjectId);
  const [createOpen, setCreateOpen] = useState(false);
  const canCreateWaitlist = useFeatureFlag(FEATURE_FLAGS.createWaitlist);
  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? "Good Morning" : hour < 18 ? "Good Afternoon" : "Good Evening";
  const displayName = user?.displayName?.trim() || user?.username?.trim() || "there";
  const isLive = activeProject?.stage === "live";

  const waitlistsQuery = useQuery<WaitlistRow[]>({
    queryKey: [`/api/waitlists?projectId=${activeProjectId}`],
    queryFn: async () => {
      const res = await fetch(`/api/waitlists?projectId=${activeProjectId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load waitlists");
      return res.json();
    },
    enabled: !!activeProjectId,
  });

  const recentPagesQuery = useQuery<{ pages: VisitedPage[] }>({
    queryKey: ["/api/me/recent-pages"],
    queryFn: async () => {
      const res = await fetch("/api/me/recent-pages", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load recent pages");
      return res.json();
    },
    staleTime: 30_000,
  });

  const statsQuery = useQuery<WaitlistStats>({
    queryKey: ["/api/projects/waitlist-stats", activeProjectId],
    queryFn: async () => {
      const res = await fetch(`/api/projects/waitlist-stats?projectId=${activeProjectId}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to load stats");
      return res.json();
    },
    enabled: !!activeProjectId,
    // Short cache keeps tab switches fast without showing stale metrics for long.
    staleTime: 30_000,
  });

  const feedbackQuery = useQuery({
    queryKey: ["home-live-feedback", activeProjectId],
    queryFn: () => fetchOwnerFeedback(activeProjectId as string, { limit: 10 }),
    enabled: !!activeProjectId,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });

  const waitlists = waitlistsQuery.data ?? [];
  const stats = statsQuery.data;
  const recentPages = recentPagesQuery.data?.pages ?? [];
  const series = stats?.series ?? [];
  const publishedWaitlist = waitlists.find((waitlist) => waitlist.status === "published") ?? null;
  const shareUrl = publishedWaitlist
    ? activeProject?.slug
      ? workspaceSiteWaitlistUrl(activeProject.slug, publishedWaitlist.slug)
      : new URL(publicWaitlistPath(publishedWaitlist.slug), window.location.origin).toString()
    : null;
  const hasMembers = (stats?.subscribers.confirmed ?? 0) > 0;
  const hasBrand =
    Boolean(activeProject?.logoUrl) ||
    Boolean(activeProject?.tagline?.trim()) ||
    Boolean(activeProject?.description?.trim()) ||
    Boolean(activeProject?.brandColor && activeProject.brandColor.toLowerCase() !== "#000000");
  const domainConnected = Boolean(activeProject?.domain);
  const canUseCustomDomain = Boolean(
    planInfo && planInfo.limits.customWaitlistDomains !== 0,
  );

  const metrics = [
    {
      key: "waitlists",
      label: "Waitlists",
      value: stats?.waitlists.total,
      icon: ListChecks,
      tone: "brand" as const,
      sparkline: series.map((point) => point.waitlists),
    },
    {
      key: "subscribers",
      label: "Members",
      value: stats?.subscribers.total,
      icon: Users,
      tone: "info" as const,
      sparkline: series.map((point) => point.subscribers),
    },
    {
      key: "referrals",
      label: "Referrals",
      value: stats?.subscribers.referred,
      icon: Share2,
      tone: "success" as const,
      sparkline: series.map((point) => point.referred),
    },
  ];

  return (
    <div className="h-full flex flex-col overflow-y-auto">
      <div className="flex-1 px-4 sm:px-6 md:px-8 pt-10 pb-8 sm:pt-14 sm:pb-12 max-w-5xl mx-auto w-full">
        <div className="flex items-start justify-between gap-4 mb-8">
          <div className="min-w-0">
            <h1 className="font-sans text-[15px] font-medium leading-tight text-foreground truncate">
              {timeGreeting}, {displayName}
            </h1>
            <p className="mt-0.5 text-[12px] font-[450] leading-snug text-fg-warm">
              {isLive
                ? "Your product is live. Keep the feedback loop moving."
                : "Your waitlists, members, and referrals in one place."}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canCreateWaitlist && (
              <Button
                design="pill"
                className="rounded-full"
                onClick={() => setCreateOpen(true)}
              >
                Create Waitlist
              </Button>
            )}
          </div>
        </div>

        {activeProjectId && (
          <SetupChecklist
            workspaceId={activeProjectId}
            hasPublishedWaitlist={Boolean(publishedWaitlist)}
            shareUrl={shareUrl}
            hasMembers={hasMembers}
            hasFeedback={(feedbackQuery.data?.stats.fromMembers ?? 0) > 0}
            hasReferral={(stats?.subscribers.referred ?? 0) > 0}
            hasBrand={hasBrand}
            isLive={Boolean(isLive)}
            domainConnected={domainConnected}
            canUseCustomDomain={canUseCustomDomain}
            onPublish={() => setCreateOpen(true)}
          />
        )}

        {/* Metrics */}
        <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
          {metrics.map((metric) => (
            <StatCard
              key={metric.key}
              label={metric.label}
              value={metric.value === undefined ? "-" : metric.value.toLocaleString()}
              icon={metric.icon}
              tone={metric.tone}
              sparkline={metric.sparkline}
            />
          ))}
        </div>

        {/* Three columns: waitlists, members, recent */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <HomeColumn
            title="Waitlists"
            action={
              waitlists.length > 0 && canCreateWaitlist ? (
                <TextButton onClick={() => setCreateOpen(true)}>New</TextButton>
              ) : undefined
            }
          >
            {waitlistsQuery.isLoading ? (
              <HomeColumnState>
                <DelayedFallback>
                  <ListSkeleton rows={3} />
                </DelayedFallback>
              </HomeColumnState>
            ) : waitlistsQuery.isError ? (
              <HomeColumnState>
                <p className="text-[12.5px] leading-relaxed text-fg-muted">
                  No data, couldn't load your waitlists.
                </p>
                <Button
                  design="pill-secondary"
                  size="xs"
                  onClick={() => waitlistsQuery.refetch()}
                >
                  Try again
                </Button>
              </HomeColumnState>
            ) : waitlists.length === 0 ? (
              <HomeColumnState>
                <p className="text-[12.5px] leading-relaxed text-fg-muted">No waitlists yet.</p>
              </HomeColumnState>
            ) : (
              waitlists.slice(0, HOME_ROWS).map((waitlist) => (
                <HomeRow
                  key={waitlist.id}
                  href={`/workspaces/waitlists/${waitlist.id}`}
                  title={waitlist.name}
                  subtitle={
                    <>
                      {waitlist.status === "published" ||
                      waitlist.status === "paused" ||
                      waitlist.status === "closed"
                        ? publicWaitlistPath(waitlist.slug)
                        : "Not published yet"}
                      {waitlist.status === "closed" && " · closed"}
                      {waitlist.subscriberCount > 0 &&
                        ` · ${waitlist.subscriberCount.toLocaleString()} members`}
                    </>
                  }
                  trailing={
                    waitlist.status === "published" ||
                    waitlist.status === "paused" ||
                    waitlist.status === "closed" ? (
                      <a
                        href={
                        activeProject?.slug
                          ? workspaceSiteWaitlistUrl(activeProject.slug, waitlist.slug)
                          : publicWaitlistPath(waitlist.slug)
                      }
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${waitlist.name} page`}
                        className="mr-[14px] inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-success no-underline transition-colors hover:bg-success/10"
                      >
                        <Globe size={15} strokeWidth={1.75} />
                      </a>
                    ) : (
                      <span
                        aria-label="Not deployed"
                        className="mr-[14px] inline-flex h-7 w-7 shrink-0 items-center justify-center text-fg-muted"
                      >
                        <Globe size={15} strokeWidth={1.75} />
                      </span>
                    )
                  }
                />
              ))
            )}
          </HomeColumn>

          <HomeColumn
            title="Members"
            action={
              <TextButton onClick={() => navigate("/workspaces/members")}>
                View all
              </TextButton>
            }
          >
            {statsQuery.isError ? (
              <HomeColumnState>
                <p className="text-[12.5px] leading-relaxed text-fg-muted">
                  Couldn't load members.
                </p>
                <Button
                  design="pill-secondary"
                  size="xs"
                  onClick={() => void statsQuery.refetch()}
                >
                  Try again
                </Button>
              </HomeColumnState>
            ) : !stats ? (
              <HomeColumnState>
                <DelayedFallback>
                  <ListSkeleton rows={3} />
                </DelayedFallback>
              </HomeColumnState>
            ) : (stats.recent ?? []).length === 0 ? (
              <HomeColumnState>
                <p className="text-[12.5px] leading-relaxed text-fg-muted">No members yet.</p>
              </HomeColumnState>
            ) : (
              (stats.recent ?? []).slice(0, HOME_ROWS).map((member) => (
                <HomeRow
                  key={member.id}
                  href={`/workspaces/members?waitlist=${member.waitlistId}&subscriber=${member.id}`}
                  leading={
                    generatedAvatars ? (
                      <img
                        src={defaultAvatarUrl(member.email)}
                        alt=""
                        className="h-8 w-8 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-hover text-[11px] font-semibold text-fg-soft">
                        {memberInitials(member)}
                      </span>
                    )
                  }
                  title={member.name || member.email}
                  subtitle={`${member.email} | ${memberJoinDate(member)}`}
                />
              ))
            )}
          </HomeColumn>

          <HomeColumn
            title="Recent"
            action={
              <TextButton onClick={() => navigate("/account/audit")}>
                View Audit
              </TextButton>
            }
          >
            {recentPagesQuery.isLoading ? (
              <HomeColumnState>
                <DelayedFallback>
                  <ListSkeleton rows={3} />
                </DelayedFallback>
              </HomeColumnState>
            ) : recentPages.length === 0 ? (
              <HomeColumnState>
                <p className="text-[12.5px] leading-relaxed text-fg-muted">
                  No data, pages you visit show up here.
                </p>
              </HomeColumnState>
            ) : (
              recentPages.slice(0, HOME_ROWS).map((page) => (
                <HomeRow
                  key={page.path}
                  href={page.path}
                  title={page.label}
                  subtitle={recentPageRoute(page.path)}
                  trailing={
                    <ChevronRight
                      size={15}
                      strokeWidth={1.75}
                      className="shrink-0 text-fg-faint transition-colors group-hover:text-foreground"
                    />
                  }
                />
              ))
            )}
          </HomeColumn>
        </div>
      </div>

      <CreateWaitlistPopup
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        currentCount={waitlists.length}
      />
    </div>
  );
}
