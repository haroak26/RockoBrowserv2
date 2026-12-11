import { useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import { TextInput } from "@/components/text-input";
import { ReviewPageShell } from "@/components/review/bits";
import { AdminPagination, AdminTable, type AdminTableColumn } from "@/components/internal/admin-ui";
import { formatDate } from "@/components/internal/bits";
import { useInternalProjects, type InternalProjectSummary } from "@/hooks/use-internal";

const COLUMNS: AdminTableColumn<InternalProjectSummary>[] = [
  {
    key: "project",
    header: "Workspace",
    render: (project) => (
      <>
        <span className="block max-w-[260px] truncate text-[13px] font-medium text-foreground">{project.name}</span>
        <span className="block max-w-[260px] truncate font-mono text-[11px] text-fg-muted">/{project.slug}</span>
      </>
    ),
  },
  {
    key: "owner",
    header: "Owner",
    render: (project) => (
      <>
        <span className="block max-w-[220px] truncate text-[13px] text-foreground">
          {project.ownerName || project.ownerEmail || "-"}
        </span>
        <span className="block max-w-[220px] truncate text-[11px] text-fg-muted">{project.ownerEmail ?? "-"}</span>
      </>
    ),
  },
  {
    key: "members",
    header: "Members",
    className: "text-[13px] tabular-nums text-foreground",
    render: (project) => project.memberCount.toLocaleString(),
  },
  {
    key: "created",
    header: "Created",
    className: "text-[13px] text-fg-muted",
    render: (project) => formatDate(project.createdAt),
  },
];

export default function AdminProjects() {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery]);

  const { data, isLoading, error } = useInternalProjects({ query: debouncedQuery, page });
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <ReviewPageShell
      title="Workspaces"
      description={data ? `${data.total.toLocaleString()} workspace${data.total === 1 ? "" : "s"}` : "Every workspace across the platform."}
    >
      <div className="mb-4 w-full max-w-[300px]">
        <TextInput
          size="sm"
          placeholder="Search workspace, slug or owner"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search workspaces"
        />
      </div>

      {error ? (
        <p className="text-[13px] text-danger">Failed to load workspaces.</p>
      ) : (
        <AdminTable
          title="All workspaces"
          description={data ? `${data.total.toLocaleString()} total` : "Loading workspaces"}
          icon={Building2}
          columns={COLUMNS}
          rows={data?.projects ?? []}
          rowKey={(project) => project.id}
          isLoading={isLoading}
          minWidth={760}
          empty="No workspaces match this search."
        />
      )}

      <AdminPagination page={page} totalPages={totalPages} onPage={setPage} />
    </ReviewPageShell>
  );
}
