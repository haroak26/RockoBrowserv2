import { useState } from "react";
import { useParams } from "wouter";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { Badge } from "@/components/ds";
import { ReviewPageShell } from "@/components/review/bits";
import { AdminCard } from "@/components/internal/admin-ui";
import { useToast } from "@/hooks/use-toast";
import {
  useInternalUser,
  useRevokeSessions,
  useUpdateAccountStatus,
  type AccountStatus,
} from "@/hooks/use-internal";
import { LabeledField, StatusPill, formatDate, formatDateTime } from "@/components/internal/bits";

const STATUS_ACTIONS: { status: AccountStatus; label: string; design: "outline" | "primary" }[] = [
  { status: "active", label: "Reactivate", design: "outline" },
  { status: "paused", label: "Pause", design: "outline" },
  { status: "banned", label: "Ban", design: "primary" },
];

export default function AdminUserDetail() {
  const params = useParams<{ id: string }>();
  const { data, isLoading, error } = useInternalUser(params.id);
  const { toast } = useToast();

  const updateStatus = useUpdateAccountStatus(params.id);
  const revokeSessions = useRevokeSessions(params.id);

  const [reason, setReason] = useState("");

  if (isLoading) {
    return (
      <ReviewPageShell title="User" description="Account details and workspace history.">
        <div className="space-y-4">
          <div className="h-[160px] animate-pulse rounded-xl bg-surface-hover" />
          <div className="h-[220px] animate-pulse rounded-xl bg-surface-hover" />
        </div>
      </ReviewPageShell>
    );
  }

  if (error || !data) {
    return (
      <ReviewPageShell
        title="User"
        description="This account could not be loaded."
        back={{ href: "/private/admin/users", label: "All users" }}
      >
        <p className="text-[13px] text-danger">User not found or failed to load.</p>
      </ReviewPageShell>
    );
  }

  const { user, projects, sessions } = data;

  const handleStatus = (status: AccountStatus) => {
    updateStatus.mutate(
      { status, reason: reason.trim() || undefined },
      {
        onSuccess: () => {
          setReason("");
          toast({ title: `Account ${status}`, variant: "success" });
        },
        onError: (err) => toast({ title: "Update failed", description: err.message, variant: "destructive" }),
      },
    );
  };

  return (
    <ReviewPageShell
      title={user.displayName || user.username}
      description={user.email}
      back={{ href: "/private/admin/users", label: "All users" }}
      actions={
        <div className="flex items-center gap-2">
          <StatusPill status={user.accountStatus} />
          {user.isStaff && (
            <Badge tone="neutral" className="capitalize">Staff</Badge>
          )}
        </div>
      }
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <AdminCard title="Account" description={`Joined ${formatDate(user.createdAt)}`}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
            <div>
              <dt className="text-[11px] uppercase tracking-[0.08em] text-fg-faint">Username</dt>
              <dd className="mt-0.5 truncate text-foreground">{user.username}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.08em] text-fg-faint">Public ID</dt>
              <dd className="mt-0.5 truncate font-mono text-[12px] text-foreground">{user.publicId}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.08em] text-fg-faint">Email verified</dt>
              <dd className="mt-0.5 text-foreground">{user.emailVerified ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.08em] text-fg-faint">Status changed</dt>
              <dd className="mt-0.5 text-foreground">{formatDateTime(user.accountStatusChangedAt)}</dd>
            </div>
          </dl>
          {user.accountStatusReason && (
            <p className="mt-3 rounded-lg bg-surface-hover px-3 py-2 text-[12px] text-fg-muted">
              Reason: {user.accountStatusReason}
            </p>
          )}

          <div className="mt-4 space-y-2 border-t border-border pt-4">
            <LabeledField label="Reason (optional)" hint="Stored with the status change and shown here.">
              <TextInput
                size="sm"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. payment dispute"
                maxLength={280}
              />
            </LabeledField>
            <div className="flex flex-wrap items-center gap-2">
              {STATUS_ACTIONS.filter((action) => action.status !== user.accountStatus).map((action) => (
                <Button
                  key={action.status}
                  design={action.design}
                  size="sm"
                  disabled={updateStatus.isPending || user.isStaff}
                  onClick={() => handleStatus(action.status)}
                >
                  {action.label}
                </Button>
              ))}
              <Button
                design="ghost"
                size="sm"
                disabled={revokeSessions.isPending}
                onClick={() =>
                  revokeSessions.mutate(undefined, {
                    onSuccess: () => toast({ title: "All sessions revoked", variant: "success" }),
                    onError: (err) => toast({ title: "Failed to revoke sessions", description: err.message, variant: "destructive" }),
                  })
                }
              >
                Sign out everywhere
              </Button>
            </div>
            {user.isStaff && (
              <p className="text-[11px] text-fg-muted">Staff accounts can't be paused or banned here.</p>
            )}
          </div>
        </AdminCard>

      </div>

      <AdminCard title="Workspaces" className="mt-5">
        {projects.length === 0 ? (
          <p className="text-[13px] text-fg-muted">No workspaces.</p>
        ) : (
          <ul className="divide-y divide-border">
            {projects.map((project) => (
              <li key={project.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-foreground">{project.name}</p>
                  <p className="truncate text-[11px] text-fg-muted">/{project.slug}</p>
                </div>
                {project.role && (
                  <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">
                    {project.role}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </AdminCard>

      <AdminCard title="Sessions" className="mt-5">
        {sessions.length === 0 ? (
          <p className="text-[13px] text-fg-muted">No active sessions.</p>
        ) : (
          <ul className="divide-y divide-border">
            {sessions.map((session) => (
              <li key={session.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-foreground">
                    {[session.browser, session.os, session.device].filter(Boolean).join(" · ") || "Unknown device"}
                  </p>
                  <p className="truncate text-[11px] text-fg-muted">
                    {session.ipAddress || "unknown IP"} · last active {formatDateTime(session.lastActiveAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AdminCard>
    </ReviewPageShell>
  );
}
