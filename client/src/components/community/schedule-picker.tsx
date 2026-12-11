import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatScheduleLabel } from "@/lib/community-insights-store";
import { Button } from "@/components/button";
import { OpenDropdownBackdrop, OpenDropdownItem, OpenDropdownMenu } from "@/components/open-dropdown";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MINUTES = Array.from({ length: 12 }, (_, index) => index * 5);

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Custom time dropdown, app menu design, no native select. */
function TimeSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number;
  options: number[];
  onChange: (value: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((state) => !state)}
        className="inline-flex h-7 min-w-[42px] items-center justify-center rounded-[8px] bg-surface-hover px-2 text-[12.5px] font-semibold tabular-nums text-foreground transition-colors hover:bg-surface-active"
      >
        {pad(value)}
      </button>
      {open && (
        <>
          <OpenDropdownBackdrop onClick={() => setOpen(false)} />
          <OpenDropdownMenu side="top" className="max-h-[196px] min-w-[62px] overflow-y-auto">
            {options.map((option) => (
              <OpenDropdownItem
                key={option}
                selected={option === value}
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
                className="justify-center px-2 tabular-nums"
              >
                {pad(option)}
              </OpenDropdownItem>
            ))}
          </OpenDropdownMenu>
        </>
      )}
    </div>
  );
}

/** Small custom month grid + time picker for scheduling a post. */
export function SchedulePicker({
  date,
  scheduledAt,
  published = true,
  idleLabel = "Draft",
  triggerClassName,
  onChange,
  onRevertToDraft,
  onShare,
}: {
  /** Display date (YYYY-MM-DD). */
  date: string;
  /** ISO timestamp when scheduled; null means publish immediately. */
  scheduledAt: string | null;
  /** Whether the entry is live on the public board. */
  published?: boolean;
  /** Chip label before anything is scheduled; the create editor says Schedule post. */
  idleLabel?: string;
  /** Extra classes for the trigger, e.g. to match a neighbouring button's height. */
  triggerClassName?: string;
  onChange: (next: { date: string; scheduledAt: string | null }) => void;
  onRevertToDraft?: () => void;
  onShare?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /** Pending selection while the calendar is open, only committed on Publish. */
  const [draft, setDraft] = useState<Date>(() => new Date());
  const rootRef = useRef<HTMLDivElement | null>(null);

  const selected = useMemo(() => {
    if (scheduledAt) {
      const parsed = new Date(scheduledAt);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    const parsed = new Date(`${date || dateKey(new Date())}T09:00:00`);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [date, scheduledAt]);

  const [viewMonth, setViewMonth] = useState(
    () => new Date(selected.getFullYear(), selected.getMonth(), 1),
  );

  useEffect(() => {
    if (!open) return;
    // Every open starts from the entry's current schedule; clicking days and
    // times only changes the draft until the owner confirms with Publish.
    setDraft(selected);
    setViewMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, selected]);

  // Re-render when a future schedule comes due so the chip flips from
  // "Scheduled" to "Published" without a reload.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!scheduledAt) return;
    const at = Date.parse(scheduledAt);
    if (!Number.isFinite(at) || at <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [scheduledAt]);
  const isScheduled = Boolean(scheduledAt && Date.parse(scheduledAt) > now);
  /** A future draft schedules the post; a past one publishes it now. */
  const draftIsScheduled = draft.getTime() > Date.now() + 30_000;

  const pickDay = (day: Date) => {
    setDraft((current) => {
      const next = new Date(day);
      next.setHours(current.getHours(), current.getMinutes(), 0, 0);
      return next;
    });
  };

  const pickTime = (hour: number, minute: number) => {
    setDraft((current) => {
      const next = new Date(current);
      next.setHours(hour, minute, 0, 0);
      return next;
    });
  };

  const commitSchedule = () => {
    onChange({
      date: dateKey(draft),
      scheduledAt: draftIsScheduled ? draft.toISOString() : null,
    });
    setOpen(false);
  };

  const days = useMemo(() => {
    const first = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
    const lead = first.getDay();
    const total = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
    const cells: (Date | null)[] = [];
    for (let i = 0; i < lead; i += 1) cells.push(null);
    for (let day = 1; day <= total; day += 1) {
      cells.push(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), day));
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [viewMonth]);

  const selectedKey = dateKey(draft);
  const todayKey = dateKey(new Date());
  const isLive = published && !isScheduled;

  const openMenu = () => {
    setMenuOpen((value) => !value);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup={isLive ? "menu" : "dialog"}
        aria-expanded={isLive ? menuOpen : open}
        onClick={() => (isLive ? openMenu() : setOpen((value) => !value))}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors",
          isScheduled
            ? "bg-surface-hover text-fg-soft hover:bg-surface-hover-strong hover:text-foreground"
            : isLive
              ? "bg-success/10 text-success hover:bg-success/20"
              : "bg-surface-hover text-fg-muted hover:bg-surface-hover-strong hover:text-foreground",
          triggerClassName,
        )}
      >
        {isScheduled ? (
          <Clock size={13} strokeWidth={2} />
        ) : isLive ? (
          <Check size={13} strokeWidth={2.25} />
        ) : (
          <CalendarDays size={13} strokeWidth={2} />
        )}
        {isScheduled && scheduledAt
          ? `Scheduled · ${formatScheduleLabel(scheduledAt)}`
          : isLive
            ? "Published"
            : idleLabel}
      </button>

      {menuOpen && (
        <>
          <OpenDropdownBackdrop onClick={() => setMenuOpen(false)} />
          <OpenDropdownMenu align="right" className="min-w-[170px]">
            <OpenDropdownItem
              onClick={() => {
                setMenuOpen(false);
                onRevertToDraft?.();
              }}
            >
              Revert to draft
            </OpenDropdownItem>
            <OpenDropdownItem
              onClick={() => {
                setMenuOpen(false);
                onShare?.();
              }}
            >
              Share
            </OpenDropdownItem>
          </OpenDropdownMenu>
        </>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="Schedule post"
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-[292px] rounded-tl-[16px] rounded-tr-[16px] rounded-bl-[16px] rounded-br-[32px] border border-border bg-background p-3 text-foreground shadow-floating"
        >
          <div className="flex items-center justify-between">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() =>
                setViewMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))
              }
              className="grid h-7 w-7 place-items-center rounded-[8px] text-fg-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <ChevronLeft size={15} strokeWidth={2} />
            </button>
            <span className="text-[12.5px] font-semibold">
              {viewMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
            </span>
            <button
              type="button"
              aria-label="Next month"
              onClick={() =>
                setViewMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))
              }
              className="grid h-7 w-7 place-items-center rounded-[8px] text-fg-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <ChevronRight size={15} strokeWidth={2} />
            </button>
          </div>

          <div className="mt-2 grid grid-cols-7 gap-0.5">
            {WEEKDAYS.map((day, index) => (
              <span
                key={`${day}-${index}`}
                className="grid h-7 place-items-center text-[10.5px] font-semibold uppercase tracking-wide text-fg-faint"
              >
                {day}
              </span>
            ))}
            {days.map((day, index) => {
              if (!day) return <span key={`blank-${index}`} className="h-8" />;
              const key = dateKey(day);
              const isSelected = key === selectedKey;
              const isToday = key === todayKey;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => pickDay(day)}
                  className={cn(
                    "grid h-8 place-items-center rounded-[8px] text-[12.5px] font-medium transition-colors",
                    isSelected
                      ? "bg-foreground text-background"
                      : isToday
                        ? "bg-surface-hover text-fg-soft"
                        : "text-fg-soft hover:bg-surface-hover hover:text-foreground",
                  )}
                >
                  {day.getDate()}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 rounded-[12px] bg-surface-hover px-2.5 py-2">
            <span className="flex items-center gap-1.5 text-[12px] font-medium text-fg-muted">
              <Clock size={13} strokeWidth={2} className="text-fg-faint" />
              Time
            </span>
            <div className="flex items-center gap-1">
              <TimeSelect
                label="Hour"
                value={draft.getHours()}
                options={HOURS}
                onChange={(hour) => pickTime(hour, draft.getMinutes())}
              />
              <span className="text-[13px] font-semibold text-fg-faint">:</span>
              <TimeSelect
                label="Minute"
                value={draft.getMinutes() - (draft.getMinutes() % 5)}
                options={MINUTES}
                onChange={(minute) => pickTime(draft.getHours(), minute)}
              />
            </div>
          </div>

          <div className="mt-3 flex items-center justify-end gap-2">
            <Button
              design="pill-secondary"
              size="sm"
              className="rounded-full"
              onClick={() => {
                onChange({ date: dateKey(new Date()), scheduledAt: null });
                setOpen(false);
              }}
            >
              Publish now
            </Button>
            <Button
              design="pill"
              size="sm"
              className="rounded-full"
              onClick={commitSchedule}
            >
              {draftIsScheduled ? "Schedule" : "Publish"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
