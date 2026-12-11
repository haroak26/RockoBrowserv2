import { Link, useLocation } from "wouter";
import { ArrowRight, Building2, CirclePause, UserCheck, Users } from "lucide-react";
import { Button } from "@/components/button";
import { MetricCard } from "@/components/ds";
import { MetricCardSkeleton } from "@/components/skeleton-cards";
import { StatusPill } from "@/components/internal/bits";
import { useInternalOverview, useInternalSession } from "@/hooks/use-internal";

function CardFooter({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-auto -mb-1 flex items-center gap-1 border-none bg-transparent pt-3 text-[12.5px] font-medium text-fg-muted transition-colors hover:text-foreground cursor-pointer"
    >
      {label} <ArrowRight size={13} />
    </button>
  );
}

export default function AdminHome() {
  const [, navigate] = useLocation();
  const { data, isLoading, error } = useInternalOverview();
  const { data: session } = useInternalSession();
  const adminName =
    session?.user.displayName ||
    session?.user.username ||
    session?.admin.email?.split("@")[0] ||
    "there";

  return (
    <div className="h-full flex flex-col overflow-y-auto">
      <div className="flex-1 px-4 sm:px-6 md:px-8 pt-10 pb-8 sm:pt-14 sm:pb-12 max-w-5xl mx-auto w-full">
        <div className="flex items-start justify-between gap-4 mb-8">
          <div className="min-w-0">
            <h1 className="font-sans text-[18px] font-semibold leading-tight text-foreground truncate">
              Welcome back,{" "}
              <span className="rocko-rainbow-text">{adminName}</span>
            </h1>
            <p className="mt-1 text-[12px] font-[450] leading-snug text-fg-warm">
              Browser access and accounts across the platform.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button design="pill-secondary" onClick={() => navigate("/private/admin/users/new")}>
              Create user
            </Button>
            <Button design="pill-secondary" onClick={() => navigate("/private/admin/users")}>
              Users
            </Button>
          </div>
        </div>

        {error && !data ? (
          <p className="text-[13px] text-danger">Failed to load the overview.</p>
        ) : (
          <>
            <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {isLoading || !data ? (
                Array.from({ length: 4 }).map((_, i) => <MetricCardSkeleton key={i} />)
              ) : (
                <>
                  <MetricCard
                    label="Total users"
                    value={data.users.total}
                    hint={`${data.users.verified} email verified`}
                    icon={Users}
                    tone="brand"
                  />
                  <MetricCard
                    label="Active"
                    value={data.users.active}
                    hint={`${data.users.newLast7Days} new in last 7 days`}
                    icon={UserCheck}
                    tone="success"
                  />
                  <MetricCard
                    label="Paused"
                    value={data.users.paused}
                    hint={`${data.users.banned} banned`}
                    icon={CirclePause}
                    tone="warning"
                  />
                  <MetricCard
                    label="Workspaces"
                    value={data.projects.total}
                    hint="Across all accounts"
                    icon={Building2}
                    tone="info"
                  />
                </>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4">
              <MetricCard label="Recent users" hint="Newest accounts" icon={Users} tone="brand" textPosition="top">
                {isLoading || !data ? (
                  <div className="space-y-2 py-1">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="h-9 w-full animate-pulse rounded bg-surface-hover" />
                    ))}
                  </div>
                ) : data.recentUsers.length === 0 ? (
                  <div className="flex flex-1 items-center py-4 text-[13px] text-fg-muted">No users yet.</div>
                ) : (
                  <ul className="flex-1">
                    {data.recentUsers.map((user) => (
                      <li key={user.id} className="border-b border-border-subtle last:border-b-0">
                        <Link
                          href={`/private/admin/users/${user.id}`}
                          className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-[8px] px-2 py-2.5 no-underline transition-colors hover:bg-surface-hover/60"
                        >
                          {user.avatarUrl ? (
                            <img src={user.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                          ) : (
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground text-[12px] font-bold text-background">
                              {(user.displayName || user.email || "?").slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium text-foreground">
                              {user.displayName || user.email}
                            </span>
                            <span className="block truncate text-[11px] text-fg-muted">{user.email}</span>
                          </span>
                          <StatusPill status={user.accountStatus} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <CardFooter label="View all users" onClick={() => navigate("/private/admin/users")} />
              </MetricCard>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
