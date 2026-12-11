import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { useLocation } from "wouter";
import {
  ArrowUpRight,
  CalendarDays,
  ExternalLink,
  Inbox,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import type {
  AccountOverview,
  DashboardCalendarEvent,
  DashboardEmailHighlight,
  DashboardSuggestion,
} from "@shared/dashboard";
import { Button } from "@/components/button";
import {
  Card,
  EmptyState,
  ListRow,
  MotionItem,
} from "@/components/rocko";
import { cn } from "@/lib/utils";

const MICRO =
  "text-[9.5px] font-medium uppercase leading-none tracking-[0.08em] text-[var(--rocko-faint)]";

function relativeTime(iso: string | null): string {
  if (!iso) return "Not synced yet";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "Not synced yet";
  const mins = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function formatEventWhen(iso: string, allDay: boolean): string {
  const dateOnly = allDay ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow = date.toDateString() === tomorrow.toDateString();
  const time = allDay
    ? "All day"
    : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Today · ${time}`;
  if (isTomorrow) return `Tomorrow · ${time}`;
  return `${date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  })} · ${time}`;
}

function Column({
  label,
  icon: Icon,
  count,
  syncing,
  footer,
  children,
}: {
  label: string;
  icon: typeof Inbox;
  count?: number;
  syncing?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card className="min-h-[360px]">
      <header className="flex h-[46px] shrink-0 items-center justify-between gap-2 border-b border-[var(--rocko-border)] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-[24px] shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-muted)]">
            <Icon className="size-[14px]" strokeWidth={1.8} />
          </span>
          <span className={cn("truncate", MICRO)}>{label}</span>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-[10px] leading-none text-[var(--rocko-faint)]">
          {syncing ? (
            <RefreshCw className="size-3 animate-spin" strokeWidth={1.8} />
          ) : typeof count === "number" ? (
            <span className="rounded-full bg-[var(--rocko-fill)] px-1.5 py-1">{count}</span>
          ) : null}
        </span>
      </header>
      <div className="min-h-0 flex-1 p-2">{children}</div>
      {footer ? (
        <footer className="shrink-0 border-t border-[var(--rocko-border)] px-3.5 py-2.5">
          {footer}
        </footer>
      ) : null}
    </Card>
  );
}

function EmailRow({
  email,
  onDismiss,
}: {
  email: DashboardEmailHighlight;
  onDismiss: () => void;
}) {
  const who = email.fromName || email.fromEmail || "Unknown sender";
  return (
    <div className="group relative">
      <a
        href={email.url ?? "#"}
        target="_blank"
        rel="noreferrer"
        className="block rounded-[10px] px-3 py-2.5 transition-colors duration-150 hover:bg-[var(--rocko-hover-fill)]"
      >
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              email.needsReview
                ? "bg-[var(--rocko-ink-soft)]"
                : "bg-[var(--rocko-line-strong)]",
            )}
          />
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
            {who}
          </span>
          <span className="shrink-0 text-[10px] leading-none text-[var(--rocko-faint)]">
            {relativeTime(email.receivedAt)}
          </span>
        </div>
        <p className="mt-1 line-clamp-1 text-[12.5px] leading-[1.45] text-[var(--rocko-fg)]">
          {email.subject || "(no subject)"}
        </p>
        {email.snippet ? (
          <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.45] text-[var(--rocko-muted)]">
            {email.snippet}
          </p>
        ) : null}
        {email.needsReview && email.reason ? (
          <p className="mt-1.5 text-[10.5px] leading-[1.4] text-[var(--rocko-muted)]">
            {email.reason}
          </p>
        ) : null}
      </a>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss email"
        title="Dismiss"
        className="absolute right-1.5 top-1.5 grid size-6 cursor-pointer place-items-center rounded-[8px] bg-[var(--rocko-surface)] text-[var(--rocko-faint)] opacity-0 transition-opacity duration-150 hover:text-[var(--rocko-fg)] group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
      >
        <X className="size-3.5" strokeWidth={1.8} />
      </button>
    </div>
  );
}

function EventRow({ event }: { event: DashboardCalendarEvent }) {
  const content = (
    <>
      <span className="w-[68px] shrink-0 text-[10.5px] font-medium leading-[1.35] text-[var(--rocko-muted)]">
        {formatEventWhen(event.start, event.allDay)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
          {event.title}
        </span>
        {event.location ? (
          <span className="mt-0.5 block truncate text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
            {event.location}
          </span>
        ) : event.attendees.length > 0 ? (
          <span className="mt-0.5 block truncate text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
            {event.attendees.map((person) => person.name || person.email).filter(Boolean).join(", ")}
          </span>
        ) : null}
      </span>
      <ArrowUpRight className="size-3.5 shrink-0 text-[var(--rocko-faint)]" strokeWidth={1.8} />
    </>
  );
  return event.url ? (
    <a
      href={event.url}
      target="_blank"
      rel="noreferrer"
      className="flex items-start gap-2 rounded-[10px] px-3 py-2.5 transition-colors duration-150 hover:bg-[var(--rocko-hover-fill)]"
    >
      {content}
    </a>
  ) : (
    <div className="flex items-start gap-2 rounded-[10px] px-3 py-2.5">{content}</div>
  );
}

function SuggestionRow({
  suggestion,
  onOpen,
}: {
  suggestion: DashboardSuggestion;
  onOpen: () => void;
}) {
  return (
    <ListRow
      label={suggestion.label}
      description={suggestion.reason}
      onClick={onOpen}
      trailing={
        <ArrowUpRight className="size-3.5 shrink-0 text-[var(--rocko-faint)]" strokeWidth={1.8} />
      }
    />
  );
}

function OverviewSkeleton() {
  return (
    <div className="grid gap-3 xl:grid-cols-3">
      {[0, 1, 2].map((index) => (
        <Card key={index} className="min-h-[360px]">
          <div className="flex h-[46px] items-center gap-2 border-b border-[var(--rocko-border)] px-3.5">
            <span className="size-[24px] rounded-[8px] bg-[var(--rocko-fill)]" />
            <span className="h-2 w-20 rounded-full bg-[var(--rocko-fill)]" />
          </div>
          <div className="space-y-4 p-4">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="space-y-2">
                <span className="block h-2.5 w-1/3 rounded-full bg-[var(--rocko-fill)]" />
                <span className="block h-2.5 w-full rounded-full bg-[var(--rocko-fill)]" />
                <span className="block h-2.5 w-4/5 rounded-full bg-[var(--rocko-fill)]" />
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

export function AccountOverviewPage() {
  const [, navigate] = useLocation();
  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async (method: "GET" | "POST" = "GET") => {
    try {
      const response = await fetch(
        method === "POST" ? "/api/account/overview/refresh" : "/api/account/overview",
        { method, credentials: "include" },
      );
      const body = (await response.json().catch(() => ({}))) as {
        overview?: AccountOverview;
        message?: string;
      };
      if (!response.ok || !body.overview) {
        throw new Error(body.message || "Could not load your overview.");
      }
      setOverview(body.overview);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your overview.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadOverview();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadOverview();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadOverview]);

  useEffect(() => {
    if (!overview?.gmailSyncing && !overview?.calendarSyncing) return;
    const timer = window.setTimeout(() => void loadOverview(), 8_000);
    return () => window.clearTimeout(timer);
  }, [overview?.gmailSyncing, overview?.calendarSyncing, loadOverview, overview]);

  const refresh = async () => {
    setRefreshing(true);
    await loadOverview("POST");
  };

  const dismiss = async (email: DashboardEmailHighlight) => {
    setOverview((current) =>
      current
        ? {
            ...current,
            emails: current.emails.filter((item) => item.id !== email.id),
            suggestions: current.suggestions.filter(
              (item) => !(item.targetType === "email" && item.targetId === email.id),
            ),
          }
        : current,
    );
    try {
      const response = await fetch(
        `/api/account/overview/emails/${encodeURIComponent(email.id)}/dismiss`,
        { method: "POST", credentials: "include" },
      );
      if (!response.ok) throw new Error("Dismiss failed");
    } catch {
      void loadOverview();
    }
  };

  const openSuggestion = (suggestion: DashboardSuggestion) => {
    navigate(`/build/new?prompt=${encodeURIComponent(suggestion.prompt)}`);
  };

  const lastUpdated = useMemo(() => relativeTime(overview?.lastUpdated ?? null), [overview?.lastUpdated]);

  if (loading && !overview) return <OverviewSkeleton />;

  const emails = overview?.emails ?? [];
  const events = overview?.events ?? [];
  const suggestions = overview?.suggestions ?? [];
  const neitherConnected = overview && !overview.gmailConnected && !overview.calendarConnected;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] leading-none text-[var(--rocko-faint)]">
          {error
            ? "Could not refresh"
            : overview?.lastUpdated
              ? `Updated ${lastUpdated.toLowerCase()}`
              : "Not synced yet"}
        </span>
        <Button
          design="pill-secondary"
          size="xs"
          onClick={() => void refresh()}
          disabled={refreshing}
        >
          <RefreshCw className={cn("size-3", refreshing && "animate-spin")} strokeWidth={1.8} />
          {refreshing ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {error && !overview ? (
        <Card>
          <EmptyState
            icon={RefreshCw}
            title="Overview unavailable"
            body={error}
            action={
              <Button design="pill-secondary" size="sm" onClick={() => void loadOverview()}>
                Try again
              </Button>
            }
          />
        </Card>
      ) : neitherConnected ? (
        <Card>
          <EmptyState
            icon={Sparkles}
            title="Connect your inbox and calendar"
            body="Rocko needs Gmail and Google Calendar to surface what matters and what's next."
            action={
              <Button design="pill" size="sm" onClick={() => navigate("/build/connectors")}>
                Open connectors
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 xl:grid-cols-3">
          <Column
            label="Needs you"
            icon={Inbox}
            count={emails.length}
            syncing={overview?.gmailSyncing}
            footer={
              <span className="flex items-center justify-between gap-2 text-[10px] text-[var(--rocko-faint)]">
                <span>{overview?.gmailConnected ? "Gmail · checked every 3h" : "Gmail not connected"}</span>
                {overview?.gmailConnected ? (
                  <a
                    href="https://mail.google.com"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 hover:text-[var(--rocko-fg)]"
                  >
                    Open <ExternalLink className="size-2.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate("/build/connectors")}
                    className="cursor-pointer hover:text-[var(--rocko-fg)]"
                  >
                    Connect
                  </button>
                )}
              </span>
            }
          >
            {!overview?.gmailConnected ? (
              <EmptyState
                icon={Inbox}
                compact
                title="Connect Gmail to see important unread mail."
              />
            ) : emails.length === 0 ? (
              <EmptyState
                icon={Inbox}
                compact
                title={overview?.gmailSyncing ? "Reading your inbox…" : "No important unread email."}
              />
            ) : (
              <ul>
                <AnimatePresence initial={false}>
                  {emails.map((email) => (
                    <MotionItem key={email.id}>
                      <EmailRow email={email} onDismiss={() => void dismiss(email)} />
                    </MotionItem>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </Column>

          <Column
            label="Next up"
            icon={CalendarDays}
            count={events.length}
            syncing={overview?.calendarSyncing}
            footer={
              <span className="flex items-center justify-between gap-2 text-[10px] text-[var(--rocko-faint)]">
                <span>{overview?.calendarConnected ? "Google Calendar · live" : "Calendar not connected"}</span>
                {overview?.calendarConnected ? (
                  <a
                    href="https://calendar.google.com"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 hover:text-[var(--rocko-fg)]"
                  >
                    Open <ExternalLink className="size-2.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate("/build/connectors")}
                    className="cursor-pointer hover:text-[var(--rocko-fg)]"
                  >
                    Connect
                  </button>
                )}
              </span>
            }
          >
            {!overview?.calendarConnected ? (
              <EmptyState
                icon={CalendarDays}
                compact
                title="Connect Google Calendar to see what's next."
              />
            ) : events.length === 0 ? (
              <EmptyState
                icon={CalendarDays}
                compact
                title={overview?.calendarSyncing ? "Checking your calendar…" : "Nothing scheduled in the next 7 days."}
              />
            ) : (
              <ul>
                <AnimatePresence initial={false}>
                  {events.map((event) => (
                    <MotionItem key={event.id}>
                      <EventRow event={event} />
                    </MotionItem>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </Column>

          <Column
            label="Rocko suggests"
            icon={Sparkles}
            count={suggestions.length}
            footer={<span className="text-[10px] text-[var(--rocko-faint)]">Based on your inbox and calendar</span>}
          >
            {suggestions.length === 0 ? (
              <EmptyState
                icon={Sparkles}
                compact
                title="No suggestions right now. Rocko will surface actions as things come up."
              />
            ) : (
              <ul>
                <AnimatePresence initial={false}>
                  {suggestions.map((suggestion) => (
                    <MotionItem key={suggestion.id}>
                      <SuggestionRow suggestion={suggestion} onOpen={() => openSuggestion(suggestion)} />
                    </MotionItem>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </Column>
        </div>
      )}
    </div>
  );
}

export default AccountOverviewPage;
