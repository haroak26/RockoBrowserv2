import { useState } from "react";
import { TextInput } from "@/components/text-input";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useProject } from "@/contexts/project-context";
import { ReviewPageShell } from "@/components/review/bits";
import { defaultAvatarUrl } from "@shared/avatar";
import { fetchWorkspaceMembers } from "@/lib/feedback-api";
import { ListSkeleton } from "@/components/ds";
import { DelayedFallback } from "@/components/DelayedFallback";

export default function MembersPage() {
  const { activeProjectId } = useProject();
  const [, setLocation] = useLocation();
  const [q, setQ] = useState("");
  const members = useQuery({
    queryKey: ["workspace-members", activeProjectId, q],
    queryFn: () => fetchWorkspaceMembers(activeProjectId as string, { q: q.trim() || undefined, limit: 100 }),
    enabled: Boolean(activeProjectId),
  });

  const rows = members.data?.members ?? [];

  return (
      <ReviewPageShell
        title="Members"
        description="One person, one row. Waitlist, feedback and email in one place."
        maxWidth="max-w-5xl"
        stackActionsOnMobile
      >
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4">
          <div className="flex w-full max-w-[360px] items-center gap-2 border-b border-[hsl(var(--card-divider))] pb-2 transition-colors focus-within:border-fg-subtle/40">
            <Search size={14} className="shrink-0 text-fg-faint" />
            <TextInput
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="Search members"
              aria-label="Search members"
              size="sm"
              variant="ghost"
              className="h-6 w-auto min-w-0 flex-1 px-0 py-0 text-[13px]"
            />
            {q ? (
              <button
                type="button"
                onClick={() => setQ("")}
                aria-label="Clear search"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-fg-faint transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>
          {rows.length > 0 && (
            <p className="text-[11.5px] font-medium text-fg-faint">
              {rows.length} member{rows.length === 1 ? "" : "s"}
            </p>
          )}
        </div>

        <div className="hidden md:block">
          <div className="grid grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1fr)_84px_110px] items-center gap-4 border-b border-[hsl(var(--card-divider))] px-3 pb-2.5 pt-1 font-sans text-[11px] font-medium uppercase tracking-[0.12em] text-fg-faint">
            <span className="text-left">Member</span>
            <span className="text-left">Source</span>
            <span className="text-left">Waitlist</span>
            <span className="text-right">Feedback</span>
            <span className="text-right">Last seen</span>
          </div>
          {members.isLoading ? (
            <div className="py-3">
              <DelayedFallback>
                <ListSkeleton rows={6} />
              </DelayedFallback>
            </div>
          ) : null}

          {rows.map((member) => (
            <button
              key={member.id}
              type="button"
              onClick={() => setLocation(`/workspaces/members/${member.id}`)}
              className="grid w-full grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1fr)_84px_110px] items-center gap-4 border-b border-[hsl(var(--card-divider))] px-3 py-3 text-left transition-colors last:border-b-0 hover:bg-surface-hover/30"
            >
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={member.avatarUrl ?? defaultAvatarUrl(member.email)}
                  alt=""
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium leading-tight text-fg-strong">
                    {member.name || member.email}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] leading-tight text-fg-warm">
                    {member.email} · Joined{" "}
                    {new Date(member.createdAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })}
                  </p>
                </div>
              </div>
              <span className="truncate text-[12px] capitalize text-fg-muted">
                {member.source}
              </span>
              <span className="truncate text-[12px] text-fg-muted">
                {member.waitlistStatus ?? "—"}
              </span>
              <span className="text-right text-[12px] tabular-nums text-foreground">
                {member.feedbackCount}
              </span>
              <span className="whitespace-nowrap text-right text-[12px] tabular-nums text-fg-warm">
                {member.lastSeenAt
                  ? new Date(member.lastSeenAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })
                  : "—"}
              </span>
            </button>
          ))}

          {!members.isLoading && rows.length === 0 && (
            <p className="py-12 text-center text-[13px] text-fg-muted">
              No members match this search.
            </p>
          )}
        </div>

        <div className="md:hidden">
          {rows.map((member) => (
            <button
              key={member.id}
              type="button"
              onClick={() => setLocation(`/workspaces/members/${member.id}`)}
              className="flex w-full flex-col gap-2 border-b border-[hsl(var(--card-divider))] px-3 py-3.5 text-left transition-colors last:border-b-0 hover:bg-surface-hover/30"
            >
              <div className="flex min-w-0 items-start gap-3">
                <img
                  src={member.avatarUrl ?? defaultAvatarUrl(member.email)}
                  alt=""
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium leading-tight text-fg-strong">
                        {member.name || member.email}
                      </p>
                      <p className="mt-0.5 truncate text-[11.5px] leading-tight text-fg-warm">
                        {member.email}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11.5px] tabular-nums text-fg-warm">
                      {member.feedbackCount} feedback
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 pl-11 text-[11.5px] text-fg-faint">
                <span className="truncate capitalize">{member.source}</span>
                <span className="truncate">{member.waitlistStatus ?? "—"}</span>
                <span className="shrink-0 tabular-nums">
                  {member.lastSeenAt
                    ? new Date(member.lastSeenAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })
                    : "—"}
                </span>
              </div>
            </button>
          ))}
          {rows.length === 0 && (
            <p className="py-12 text-center text-[13px] text-fg-muted">
              No members match this search.
            </p>
          )}
        </div>
      </ReviewPageShell>
  );
}
