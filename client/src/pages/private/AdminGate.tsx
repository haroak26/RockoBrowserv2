import { useEffect } from "react";
import { Route, Switch, useLocation } from "wouter";
import { InternalShell } from "@/components/internal/InternalShell";
import { ReviewPageShell } from "@/components/review/bits";
import { InternalApiError, useInternalSession } from "@/hooks/use-internal";
import AdminHome from "@/pages/private/AdminHome";
import AdminUsers from "@/pages/private/AdminUsers";
import AdminUserDetail from "@/pages/private/AdminUserDetail";
import AdminCreateUser from "@/pages/private/AdminCreateUser";
import AdminSignIns from "@/pages/private/AdminSignIns";
import AdminProjects from "@/pages/private/AdminProjects";
import AdminAudit from "@/pages/private/AdminAudit";
import AdminAccessCodes from "@/pages/private/AdminAccessCodes";

function AdminLoading() {
  return (
    <div className="flex h-dvh items-center justify-center bg-background" aria-busy="true" aria-label="Loading">
      <div className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-foreground/60" />
    </div>
  );
}

function AdminMissing() {
  return (
    <ReviewPageShell title="Page not found" description="The page you're looking for doesn't exist.">
      <p className="text-[13px] text-fg-muted">Check the URL or open the overview from the sidebar.</p>
    </ReviewPageShell>
  );
}

export default function AdminGate() {
  const [location, navigate] = useLocation();
  const { data, isLoading, error } = useInternalSession();

  useEffect(() => {
    document.title = "Admin | Rocko";
  }, []);

  useEffect(() => {
    if (error instanceof InternalApiError && error.status === 401) {
      navigate(`/auth/login?next=${encodeURIComponent(location)}`, { replace: true });
    }
  }, [error, location, navigate]);

  if (isLoading) return <AdminLoading />;
  // Authenticated non-staff never learn this area exists.
  if (error || !data) return <AdminMissing />;

  return (
    <InternalShell session={data}>
      <Switch>
        <Route path="/private/admin" component={AdminHome} />
        <Route path="/private/admin/users" component={AdminUsers} />
        <Route path="/private/admin/users/new" component={AdminCreateUser} />
        <Route path="/private/admin/users/:id" component={AdminUserDetail} />
        <Route path="/private/admin/access-codes" component={AdminAccessCodes} />
        <Route path="/private/admin/workspaces" component={AdminProjects} />
        <Route path="/private/admin/projects" component={AdminProjects} />
        <Route path="/private/admin/signins" component={AdminSignIns} />
        <Route path="/private/admin/audit" component={AdminAudit} />
        <Route component={AdminMissing} />
      </Switch>
    </InternalShell>
  );
}
