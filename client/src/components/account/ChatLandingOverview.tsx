import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import { ArrowUpRight, X } from "lucide-react";
import type {
  AccountOverview,
  DashboardCalendarEvent,
  DashboardEmailHighlight,
} from "@shared/dashboard";
import { MotionItem } from "@/components/rocko";
import { useUser } from "@/hooks/use-user";
import { cn } from "@/lib/utils";

function importanceTone(importance: number): string {
  if (importance >= 75) return "bg-[var(--rocko-danger)]";
  if (importance >= 45) return "bg-[var(--rocko-warning)]";
  return "bg-[var(--rocko-mid-soft)]";
}

function relativeTime(iso: string | null): string {
  if (!iso) return "Now";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "Now";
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
    month: "short",
    day: "numeric",
  })} · ${time}`;
}

function LandingColumn({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col">
      <header className="flex h-8 shrink-0 items-center">
        <h2 className="truncate font-sans text-[14px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
          {title}
        </h2>
      </header>
      <div className="mt-0 h-px w-full shrink-0 bg-[var(--rocko-line)]" />
      <div className="h-[200px] min-h-0 overflow-y-auto overscroll-contain">
        {children}
      </div>
    </section>
  );
}

function LandingEmailRow({
  email,
  onDismiss,
}: {
  email: DashboardEmailHighlight;
  onDismiss: () => void;
}) {
  const who = email.fromName || email.fromEmail || "Unknown sender";
  const level = Math.max(0, Math.min(100, email.importance));
  const filled = Math.min(6, Math.ceil((level / 100) * 6));
  return (
    <div className="group relative flex min-h-[52px] items-center transition-colors hover:bg-[var(--rocko-hover-fill)]">
      <a
        href={email.url ?? "#"}
        target="_blank"
        rel="noreferrer"
        className="flex min-w-0 flex-1 items-center gap-2 px-1 py-2"
      >
        <span
          role="img"
          aria-label={`Importance ${level}%`}
          title={`Importance ${level}%`}
          className="flex w-1 shrink-0 flex-col gap-px"
        >
          {Array.from({ length: 6 }).map((_, index) => (
            <span
              key={index}
              className={cn(
                "size-1 rounded-[1px]",
                index >= 6 - filled
                  ? importanceTone(level)
                  : "bg-[var(--rocko-line-strong)]",
              )}
            />
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
              {who}
            </span>
            <span className="shrink-0 text-[9.5px] leading-none text-[var(--rocko-faint)]">
              {relativeTime(email.receivedAt)}
            </span>
          </span>
          <span className="mt-0.5 block truncate text-[11.5px] leading-tight text-[var(--rocko-fg)]">
            {email.subject || "(no subject)"}
          </span>
          {email.snippet ? (
            <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[var(--rocko-muted)]">
              {email.snippet}
            </span>
          ) : null}
        </span>
      </a>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss email"
        title="Dismiss"
        className="mr-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-[7px] text-[var(--rocko-faint)] opacity-0 transition-opacity duration-150 hover:text-[var(--rocko-fg)] group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
      >
        <X className="size-3" strokeWidth={1.8} />
      </button>
    </div>
  );
}

function LandingEventRow({ event }: { event: DashboardCalendarEvent }) {
  const [dateLabel, ...rest] = formatEventWhen(
    event.start,
    event.allDay,
  ).split(" · ");
  const timeLabel = rest.join(" · ");
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
          {event.title}
        </span>
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[10px] leading-none text-[var(--rocko-faint)]">
          <span className="truncate">{dateLabel}</span>
          {timeLabel ? (
            <span
              aria-hidden="true"
              className="h-2.5 w-px shrink-0 bg-[var(--rocko-line-strong)]"
            />
          ) : null}
          {timeLabel ? <span className="shrink-0">{timeLabel}</span> : null}
          {event.location ? (
            <span className="truncate text-[var(--rocko-muted)]">
              · {event.location}
            </span>
          ) : null}
        </span>
      </span>
      <ArrowUpRight
        className="size-3.5 shrink-0 text-[var(--rocko-faint)]"
        strokeWidth={1.8}
      />
    </>
  );

  return event.url ? (
    <a
      href={event.url}
      target="_blank"
      rel="noreferrer"
      className="group flex min-h-[50px] items-center gap-2 rounded-[8px] px-1.5 py-2 transition-colors hover:bg-[var(--rocko-hover-fill)]"
    >
      {content}
    </a>
  ) : (
    <div className="group flex min-h-[50px] items-center gap-2 rounded-[8px] px-1.5 py-2 transition-colors hover:bg-[var(--rocko-hover-fill)]">
      {content}
    </div>
  );
}

function LandingEmpty({ title, body }: { title: string; body?: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
      <p className="text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
        {title}
      </p>
      {body ? (
        <p className="max-w-[220px] text-[11px] leading-relaxed text-[var(--rocko-muted)]">
          {body}
        </p>
      ) : null}
    </div>
  );
}

function LandingOverviewSkeleton() {
  return (
    <div className="grid w-full grid-cols-2 gap-5">
      {[0, 1].map((column) => (
        <div key={column} className="flex min-w-0 animate-pulse flex-col">
          <div className="flex h-8 items-center">
            <span className="h-2.5 w-24 rounded-full bg-[var(--rocko-fill)]" />
          </div>
          <div className="mt-0 h-px w-full bg-[var(--rocko-line)]" />
          <div className="divide-y divide-[var(--rocko-line)]">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex min-h-[52px] flex-col justify-center gap-1.5 px-1">
                <span className="h-2 w-1/3 rounded-full bg-[var(--rocko-fill)]" />
                <span className="h-2 w-4/5 rounded-full bg-[var(--rocko-fill)]" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Chat landing dashboard: latest emails on the left, upcoming events on the
 * right, using the cardless home-column grammar. Falls back to the normal
 * suggestion rows until the account has both Gmail and Google Calendar
 * connected.
 */
export function ChatLandingOverview({
  enabled,
  fallback,
}: {
  enabled: boolean;
  fallback: ReactNode;
}) {
  const { data: user } = useUser();
  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/account/overview", {
        credentials: "include",
      });
      const body = (await response.json().catch(() => ({}))) as {
        overview?: AccountOverview;
      };
      if (!response.ok || !body.overview) throw new Error("Overview unavailable");
      setOverview(body.overview);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled || !user) return;
    void load();
  }, [enabled, user, load]);

  const dismiss = async (email: DashboardEmailHighlight) => {
    setOverview((current) =>
      current
        ? {
            ...current,
            emails: current.emails.filter((item) => item.id !== email.id),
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
      void load();
    }
  };

  if (!enabled || !user) return <>{fallback}</>;
  if (loading && !overview) return <LandingOverviewSkeleton />;
  if (failed || !overview || !overview.gmailConnected || !overview.calendarConnected) {
    return <>{fallback}</>;
  }

  const emails = overview.emails ?? [];
  const events = overview.events ?? [];

  return (
    <div className="grid w-full grid-cols-2 gap-5">
      <LandingColumn title="Priority Mail">
        {emails.length === 0 ? (
          <LandingEmpty
            title="No priority mail right now."
            body="Nothing needs your attention just yet."
          />
        ) : (
          <ul className="divide-y divide-[var(--rocko-line)]">
            <AnimatePresence initial={false}>
              {emails.map((email) => (
                <MotionItem key={email.id}>
                  <LandingEmailRow
                    email={email}
                    onDismiss={() => void dismiss(email)}
                  />
                </MotionItem>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </LandingColumn>

      <LandingColumn title="Upcoming Events">
        {events.length === 0 ? (
          <LandingEmpty title="Nothing scheduled in the next 7 days." />
        ) : (
          <ul className="space-y-1 py-0.5">
            <AnimatePresence initial={false}>
              {events.map((event) => (
                <MotionItem key={event.id}>
                  <LandingEventRow event={event} />
                </MotionItem>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </LandingColumn>
    </div>
  );
}
