import { Link, useParams } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useProject } from "@/contexts/project-context";
import { ListSkeleton } from "@/components/ds";
import { defaultAvatarUrl } from "@shared/avatar";
import { fetchWorkspaceMember, updateWorkspaceMember } from "@/lib/feedback-api";

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 flex-row items-center justify-between gap-3 py-3">
      <span className="shrink-0 text-[13.5px] font-medium leading-tight text-fg-strong">{label}</span>
      <span className="min-w-0 text-right text-[12px] font-medium text-fg-muted">{children}</span>
    </div>
  );
}

function PreferenceRow({
  label,
  checked,
  onChange,
  last,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  last?: boolean;
}) {
  return (
    <label
      className={`flex items-center justify-between gap-3 py-2.5 text-[13px] text-foreground ${
        last ? "" : "border-b border-[hsl(var(--card-divider))]"
      }`}
    >
      {label}
      <input
        type="checkbox"
        className="h-4 w-4 accent-[hsl(var(--brand))]"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-fg-faint">{children}</p>
  );
}

export default function MemberDetailPage() {
  const { activeProjectId } = useProject();
  const { memberId = "" } = useParams<{ memberId: string }>();
  const queryClient = useQueryClient();

  const detail = useQuery({
    queryKey: ["workspace-member", activeProjectId, memberId],
    queryFn: () => fetchWorkspaceMember(activeProjectId as string, memberId),
    enabled: Boolean(activeProjectId && memberId),
  });

  const update = useMutation({
    mutationFn: (patch: {
      notifyStatusChanges?: boolean;
      notifyReleases?: boolean;
      emailOptedOut?: boolean;
    }) => updateWorkspaceMember(activeProjectId as string, memberId, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["workspace-member", activeProjectId, memberId],
      });
      void queryClient.invalidateQueries({ queryKey: ["workspace-members", activeProjectId] });
    },
  });

  const member = detail.data?.member;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 pb-10 pt-10 sm:px-6 sm:pt-14 md:px-8">
        <Link
          href="/workspaces/members"
          className="inline-flex items-center gap-1 text-[12px] font-medium text-fg-muted no-underline transition-colors hover:text-foreground"
        >
          <ChevronLeft size={13} />
          Back to members
        </Link>

        {detail.isLoading ? (
          <div className="mt-7">
            <ListSkeleton rows={4} />
          </div>
        ) : !member ? (
          <p className="mt-7 text-[13px] text-fg-muted">
            {detail.error instanceof Error ? detail.error.message : "Member not found"}
          </p>
        ) : (
          <div className="mt-7 flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_240px] lg:items-start lg:gap-x-10">
            <div className="min-w-0">
              <section>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                  <img
                    src={member.avatarUrl ?? defaultAvatarUrl(member.email)}
                    alt=""
                    className="h-14 w-14 shrink-0 rounded-full object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <h1 className="truncate text-[18px] font-semibold leading-tight text-foreground">
                      {member.name || member.email}
                    </h1>
                    <p className="mt-1 min-w-0 truncate text-[12.5px] leading-tight text-fg-muted">
                      {member.email}
                    </p>
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[1.6] text-fg-warm">
                      <span className="capitalize">{member.source}</span>
                      <span
                        aria-hidden="true"
                        className="h-3 w-px shrink-0 rounded-full bg-[hsl(var(--card-divider))]"
                      />
                      <span>First seen {formatDate(member.firstSeenAt)}</span>
                      <span
                        aria-hidden="true"
                        className="h-3 w-px shrink-0 rounded-full bg-[hsl(var(--card-divider))]"
                      />
                      <span>Last seen {formatDate(member.lastSeenAt)}</span>
                    </p>
                  </div>
                </div>
              </section>

              <section className="mt-8">
                <SectionTitle>Email preferences</SectionTitle>
                <div className="mt-2 border-t border-[hsl(var(--card-divider))]">
                  <PreferenceRow
                    label="Status changes"
                    checked={member.notifyStatusChanges}
                    onChange={(checked) => update.mutate({ notifyStatusChanges: checked })}
                  />
                  <PreferenceRow
                    label="Release notifications"
                    checked={member.notifyReleases}
                    onChange={(checked) => update.mutate({ notifyReleases: checked })}
                  />
                  <PreferenceRow
                    label="Stop all feedback email"
                    checked={Boolean(member.emailOptedOutAt)}
                    onChange={(checked) => update.mutate({ emailOptedOut: checked })}
                    last
                  />
                </div>
              </section>

              <section className="mt-8">
                <SectionTitle>Waitlist entries</SectionTitle>
                <div className="mt-1">
                  {(detail.data?.waitlistEntries ?? []).map((entry) => (
                    <div
                      key={String(entry.id)}
                      className="flex items-center justify-between gap-3 border-b border-[hsl(var(--card-divider))] py-3 text-[12.5px] last:border-b-0"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="font-medium capitalize text-foreground">
                          {String(entry.status)}
                        </span>
                        <span className="truncate text-fg-faint">
                          Joined {formatDate(String(entry.createdAt ?? ""))}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-fg-muted">
                        #{String(entry.position)}
                      </span>
                    </div>
                  ))}
                  {(detail.data?.waitlistEntries ?? []).length === 0 && (
                    <p className="py-3 text-[12.5px] text-fg-muted">No waitlist entries.</p>
                  )}
                </div>
              </section>

              <section className="mt-8">
                <SectionTitle>Feedback</SectionTitle>
                <div className="mt-1">
                  {(detail.data?.feedback ?? []).map((item) => (
                    <div
                      key={item.id}
                      className="border-b border-[hsl(var(--card-divider))] py-3 last:border-b-0"
                    >
                      <p className="truncate text-[13px] font-medium text-foreground">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-fg-faint">
                        {item.status.replace(/_/g, " ")} · {formatDate(item.createdAt)}
                      </p>
                    </div>
                  ))}
                  {(detail.data?.feedback ?? []).length === 0 && (
                    <p className="py-3 text-[12.5px] text-fg-muted">No feedback yet.</p>
                  )}
                </div>
              </section>

              <section className="mt-8">
                <SectionTitle>Emails</SectionTitle>
                <div className="mt-1">
                  {(detail.data?.emails ?? []).slice(0, 12).map((email, index) => (
                    <div
                      key={String(email.id ?? index)}
                      className="flex items-center justify-between gap-3 border-b border-[hsl(var(--card-divider))] py-3 text-[12px] last:border-b-0"
                    >
                      <span className="truncate capitalize text-fg-muted">
                        {String(email.type ?? "email").replace(/_/g, " ")}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-fg-faint">
                        <span>{String(email.status ?? "")}</span>
                        <span className="tabular-nums">
                          {formatDate(String(email.createdAt ?? ""))}
                        </span>
                      </span>
                    </div>
                  ))}
                  {(detail.data?.emails ?? []).length === 0 && (
                    <p className="py-3 text-[12.5px] text-fg-muted">No email log yet.</p>
                  )}
                </div>
              </section>
            </div>

            <aside className="lg:sticky lg:top-6">
              <section>
                <h2 className="text-[15px] font-medium leading-tight text-foreground">
                  Member details
                </h2>
                <div className="mt-3 overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
                  <div className="divide-y divide-[hsl(var(--card-divider))] px-4">
                    <DetailRow label="Name">{member.name || "—"}</DetailRow>
                    <DetailRow label="Email">
                      <span className="break-all">{member.email}</span>
                    </DetailRow>
                    <DetailRow label="Source">
                      <span className="capitalize">{member.source}</span>
                    </DetailRow>
                    <DetailRow label="Email health">
                      <span className="capitalize">{member.emailHealth}</span>
                    </DetailRow>
                    <DetailRow label="Waitlists">
                      <span className="tabular-nums">
                        {detail.data?.waitlistEntries?.length ?? 0}
                      </span>
                    </DetailRow>
                    <DetailRow label="Feedback">
                      <span className="tabular-nums">{detail.data?.feedback?.length ?? 0}</span>
                    </DetailRow>
                    <DetailRow label="First seen">{formatDate(member.firstSeenAt)}</DetailRow>
                    <DetailRow label="Last seen">{formatDate(member.lastSeenAt)}</DetailRow>
                  </div>
                </div>
              </section>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
