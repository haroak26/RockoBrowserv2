import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Users } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { PillFilter } from "@/components/ds";
import { ReviewPageShell } from "@/components/review/bits";
import { AdminPagination, AdminTable, type AdminTableColumn } from "@/components/internal/admin-ui";
import { StatusPill, formatDate } from "@/components/internal/bits";
import { useInternalUsers, type AccountStatus, type InternalUser } from "@/hooks/use-internal";

const FILTERS: { id: AccountStatus | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "paused", label: "Paused" },
  { id: "banned", label: "Banned" },
];

const COLUMNS: AdminTableColumn<InternalUser>[] = [
  {
    key: "user",
    header: "User",
    render: (user) => (
      <Link href={`/private/admin/users/${user.id}`} className="flex items-center gap-2.5">
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-bold text-background">
            {(user.displayName || user.email || "?").slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-foreground">
            {user.displayName || user.username}
          </span>
          <span className="block truncate text-[11px] text-fg-muted">{user.email}</span>
        </span>
      </Link>
    ),
  },
  {
    key: "status",
    header: "Status",
    render: (user) => <StatusPill status={user.accountStatus} />,
  },
  {
    key: "projects",
    header: "Workspaces",
    className: "text-[13px] text-fg-muted",
    render: (user) => (
      <span className="block max-w-[220px] truncate">
        {user.projects.length === 0 ? "-" : user.projects.map((w) => w.name).join(", ")}
      </span>
    ),
  },
  {
    key: "joined",
    header: "Joined",
    className: "text-[13px] text-fg-muted",
    render: (user) => formatDate(user.createdAt),
  },
];

export default function AdminUsers() {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [status, setStatus] = useState<AccountStatus | "all">("all");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, status]);

  const { data, isLoading, error } = useInternalUsers({ query: debouncedQuery, status, page });
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <ReviewPageShell
      title="Users"
      description={data ? `${data.total.toLocaleString()} account${data.total === 1 ? "" : "s"}` : "All accounts across the platform."}
      actions={
        <Link href="/private/admin/users/new" className="inline-flex">
          <Button design="pill-secondary" size="sm">Create user</Button>
        </Link>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-full max-w-[300px]">
          <TextInput
            size="sm"
            placeholder="Search email, name or username"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search users"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {FILTERS.map((filter) => (
            <PillFilter key={filter.id} active={status === filter.id} onClick={() => setStatus(filter.id)}>
              {filter.label}
            </PillFilter>
          ))}
        </div>
      </div>

      {error ? (
        <p className="text-[13px] text-danger">Failed to load users.</p>
      ) : (
        <AdminTable
          title="All users"
          description={data ? `${data.total.toLocaleString()} total` : "Loading users"}
          icon={Users}
          columns={COLUMNS}
          rows={data?.users ?? []}
          rowKey={(user) => user.id}
          isLoading={isLoading}
          minWidth={760}
          empty="No users match these filters."
        />
      )}

      <AdminPagination page={page} totalPages={totalPages} onPage={setPage} />
    </ReviewPageShell>
  );
}
