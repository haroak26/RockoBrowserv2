import { useState } from "react";
import { ScrollText } from "lucide-react";
import { ReviewPageShell } from "@/components/review/bits";
import { AdminPagination, AdminTable, type AdminTableColumn } from "@/components/internal/admin-ui";
import { formatDateTime } from "@/components/internal/bits";
import { useInternalAudit, type InternalAuditEvent } from "@/hooks/use-internal";

const COLUMNS: AdminTableColumn<InternalAuditEvent>[] = [
  {
    key: "when",
    header: "When",
    className: "whitespace-nowrap text-[12px] text-fg-muted",
    render: (event) => formatDateTime(event.createdAt),
  },
  {
    key: "actor",
    header: "Actor",
    render: (event) => (
      <span className="block max-w-[220px] truncate text-[13px] text-foreground">{event.email ?? event.userId}</span>
    ),
  },
  {
    key: "action",
    header: "Action",
    className: "whitespace-nowrap",
    render: (event) => (
      <span className="rounded-[6px] bg-surface-hover px-1.5 py-0.5 font-mono text-[11px] text-fg-muted">
        {event.action}
      </span>
    ),
  },
  {
    key: "details",
    header: "Details",
    render: (event) => (
      <span className="block max-w-[360px] truncate text-[12px] text-fg-muted">{event.details || "-"}</span>
    ),
  },
  {
    key: "ip",
    header: "IP",
    className: "whitespace-nowrap font-mono text-[11px] text-fg-muted",
    render: (event) => event.ipAddress || "-",
  },
];

export default function AdminAudit() {
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useInternalAudit({ page });
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <ReviewPageShell
      title="Audit Log"
      description={data ? `${data.total.toLocaleString()} event${data.total === 1 ? "" : "s"}` : "Staff and account actions recorded across the platform."}
    >
      {error ? (
        <p className="text-[13px] text-danger">Failed to load the audit log.</p>
      ) : (
        <AdminTable
          title="Audit Log"
          description={data ? `${data.total.toLocaleString()} recorded event${data.total === 1 ? "" : "s"}` : "Loading events"}
          icon={ScrollText}
          columns={COLUMNS}
          rows={data?.events ?? []}
          rowKey={(event) => event.id}
          isLoading={isLoading}
          skeletonRows={8}
          minWidth={860}
          empty="No audit events yet."
        />
      )}

      <AdminPagination page={page} totalPages={totalPages} onPage={setPage} />
    </ReviewPageShell>
  );
}
