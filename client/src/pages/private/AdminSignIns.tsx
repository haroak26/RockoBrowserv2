import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/button";
import { useToast } from "@/hooks/use-toast";
import { useInternalSignIns, useRevokeOtherSessions, type InternalSignInEvent } from "@/hooks/use-internal";
import { ReviewPageShell } from "@/components/review/bits";
import { AdminTable, type AdminTableColumn } from "@/components/internal/admin-ui";
import { formatDateTime } from "@/components/internal/bits";

const COLUMNS: AdminTableColumn<InternalSignInEvent>[] = [
  {
    key: "when",
    header: "When",
    className: "whitespace-nowrap text-[12px] text-fg-muted",
    render: (event) => formatDateTime(event.createdAt),
  },
  {
    key: "result",
    header: "Result",
    render: (event) => (
      <>
        <span className={event.success ? "text-[12px] font-semibold text-success" : "text-[12px] font-semibold text-danger"}>
          {event.success ? "Success" : "Failed"}
        </span>
        {!event.success && event.failureReason && (
          <span className="ml-1.5 text-[11px] text-fg-muted">({event.failureReason.replace(/_/g, " ")})</span>
        )}
      </>
    ),
  },
  {
    key: "device",
    header: "Device",
    className: "text-[12px] text-foreground",
    render: (event) => [event.browser, event.os, event.device].filter(Boolean).join(" · ") || "Unknown device",
  },
  {
    key: "ip",
    header: "IP",
    className: "whitespace-nowrap font-mono text-[11px] text-fg-muted",
    render: (event) => event.ipAddress || "-",
  },
  {
    key: "location",
    header: "Location",
    className: "text-[12px] text-fg-muted",
    render: (event) => event.location || "-",
  },
];

export default function AdminSignIns() {
  const { data, isLoading, error } = useInternalSignIns();
  const { toast } = useToast();
  const revokeOthers = useRevokeOtherSessions();

  const events = data?.events ?? [];
  const lastSuccess = events.find((event) => event.success);

  return (
    <ReviewPageShell
      title="Sign-ins"
      description="Every admin sign-in attempt, newest first. Sessions expire after 5 minutes of inactivity and only one device can be signed in."
      actions={
        <Button
          design="pill-secondary"
          isLoading={revokeOthers.isPending}
          onClick={() =>
            revokeOthers.mutate(undefined, {
              onSuccess: () => toast({ title: "Other sessions revoked", variant: "success" }),
              onError: (err) => toast({ title: "Failed to revoke sessions", description: err.message, variant: "destructive" }),
            })
          }
        >
          Sign out other devices
        </Button>
      }
    >
      {lastSuccess && (
        <p className="mb-4 text-[12px] text-fg-muted">
          Last successful sign-in: {formatDateTime(lastSuccess.createdAt)} ·{" "}
          {[lastSuccess.browser, lastSuccess.os, lastSuccess.device].filter(Boolean).join(" · ") || "Unknown device"}
          {lastSuccess.ipAddress ? ` · ${lastSuccess.ipAddress}` : ""}
        </p>
      )}

      {error ? (
        <p className="text-[13px] text-danger">Failed to load sign-in history.</p>
      ) : (
        <AdminTable
          title="History"
          description={data ? `${events.length.toLocaleString()} recent attempt${events.length === 1 ? "" : "s"}` : "Loading sign-ins"}
          icon={ShieldCheck}
          columns={COLUMNS}
          rows={events}
          rowKey={(event) => event.id}
          isLoading={isLoading}
          minWidth={760}
          empty="No sign-ins recorded yet."
        />
      )}
    </ReviewPageShell>
  );
}
