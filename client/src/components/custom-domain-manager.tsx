import { useEffect, useId, useRef, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Globe2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/button";
import { Badge, ListSkeleton, ModalCard } from "@/components/ds";
import { TextInput } from "@/components/text-input";
import { useProject } from "@/contexts/project-context";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  customDomainBaseDomain,
  customDomainHostname,
  customDomainSubdomainLabel,
  normalizeHost,
} from "@shared/host";
import {
  connectDomain,
  disconnectDomain,
  fetchDomains,
  refreshDomain,
  type CustomDomainRow,
  type CustomDomainTargetType,
} from "@/lib/custom-domains-api";

const HOSTNAME_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

const STATUS_META: Record<
  CustomDomainRow["status"],
  { label: string; tone: "success" | "warning" | "danger"; dot: string }
> = {
  active: { label: "Connected", tone: "success", dot: "bg-success" },
  pending: { label: "Pending DNS", tone: "warning", dot: "bg-warning" },
  error: { label: "Needs attention", tone: "danger", dot: "bg-danger" },
};

function DomainStatusTag({ status }: { status: CustomDomainRow["status"] }) {
  const meta = STATUS_META[status];
  const tone =
    meta.tone === "success"
      ? "bg-success/10 text-success"
      : meta.tone === "warning"
        ? "bg-warning/10 text-warning"
        : "bg-danger/10 text-danger";
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[10.5px] font-semibold leading-none",
        tone,
      )}
    >
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
      {meta.label}
    </span>
  );
}

function CopyValue({ value }: { value: string }) {
  const { toast } = useToast();
  return (
    <button
      type="button"
      title="Copy"
      aria-label={`Copy ${value}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(
          () => toast({ title: "Copied", variant: "success" }),
          () => toast({ title: "Could not copy", variant: "destructive" }),
        );
      }}
      className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-none bg-transparent text-fg-faint transition-colors hover:bg-surface-hover hover:text-foreground"
    >
      <Copy size={11} strokeWidth={2} />
    </button>
  );
}

function DnsRecords({ domain }: { domain: CustomDomainRow }) {
  const records: { type: string; host: string; value: string }[] = [];
  if (domain.cnameTarget) {
    records.push({ type: "CNAME", host: domain.hostname, value: domain.cnameTarget });
  }
  if (domain.verificationName && domain.verificationValue) {
    records.push({ type: "TXT", host: domain.verificationName, value: domain.verificationValue });
  }
  if (records.length === 0) return null;

  return (
    <div className="mt-3 border-t border-[hsl(var(--card-divider))] pt-3">
        {records.map((record, index) => (
          <div
            key={`${record.type}-${record.host}`}
            className={cn(
              "flex items-start gap-3 py-3",
              index > 0 && "border-t border-[hsl(var(--card-divider))]",
            )}
          >
            <Badge
              tone={record.type === "CNAME" ? "brand" : "info"}
              className="mt-0.5 shrink-0 font-mono tracking-wide"
            >
              {record.type}
            </Badge>
            <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium leading-none text-fg-faint">Host</p>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <p className="min-w-0 break-all font-mono text-[12px] leading-snug text-foreground">
                    {record.host}
                  </p>
                  <CopyValue value={record.host} />
                </div>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-medium leading-none text-fg-faint">Value</p>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <p className="min-w-0 break-all font-mono text-[12px] leading-snug text-foreground">
                    {record.value}
                  </p>
                  <CopyValue value={record.value} />
                </div>
              </div>
            </div>
          </div>
        ))}
      <p className="mt-3 text-[11.5px] leading-relaxed text-fg-warm">
        Add these at your DNS provider, then re-check. SSL is provisioned automatically once the
        records resolve, this can take a few minutes. Use a subdomain if your provider doesn't
        allow a CNAME on the apex.
      </p>
    </div>
  );
}

/** Upgrade prompt shown when the plan has no custom-domain allowance left. */
export function DomainsUpgradeNotice() {
  return (
    <div className="flex flex-col gap-4 border-y border-[hsl(var(--card-divider))] py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium leading-tight text-foreground">
          Connect your own domains
        </p>
        <p className="mt-1 text-[12px] font-[450] leading-relaxed text-fg-warm">
          Use one custom domain for both your waitlist and community. Custom domains are
          available on the Business plan.
        </p>
      </div>
      <Link href="/workspaces/configure/billing" className="inline-flex shrink-0">
        <Button design="pill" size="sm">
          Upgrade
        </Button>
      </Link>
    </div>
  );
}

export function CustomDomainManager({
  projectId,
  targetType,
  targetId,
  title = "Custom domain",
  hostnamePreset = targetType,
  suppressUpgrade = false,
}: {
  projectId: string;
  targetType: CustomDomainTargetType;
  /** Required for waitlists; communities resolve via the workspace. */
  targetId?: string;
  /** Section heading, defaults to "Custom domain". */
  title?: string;
  /** The page-level upgrade notice already covers this target. */
  suppressUpgrade?: boolean;
  /**
   * Label and prefix to use while entering the domain. A project domain
   * reserved before its first waitlist still uses the waitlist preset, so it
   * ends up on the same hostname the waitlist would have connected directly.
   */
  hostnamePreset?: CustomDomainTargetType;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { activeProject } = useProject();
  const [hostname, setHostname] = useState("");
  const [domainTouched, setDomainTouched] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<CustomDomainRow | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [confirmHost, setConfirmHost] = useState("");
  const [removeError, setRemoveError] = useState<string | null>(null);
  const removeFormId = useId();

  const queryKey = ["custom-domains", projectId];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => fetchDomains(projectId),
    enabled: !!projectId,
    retry: 1,
    // Domains are often connected from another device. Always revalidate when
    // the tab regains focus and when this screen mounts.
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
  });

  const domains = (data?.domains ?? []).filter(
    (domain) =>
      domain.targetType === targetType && (targetId ? domain.targetId === targetId : true),
  );
  // Domains reserved before a page exists use the waitlist allowance.
  const limit =
    targetType === "project" ? (data?.limits.waitlist ?? 0) : (data?.limits[targetType] ?? 0);
  const canConnect = limit === "unlimited" || (typeof limit === "number" && domains.length < limit);

  /* Waitlist and community domains always use their preset label, owners only
     enter the domain they own. Seed the field with the workspace website so
     most owners can connect without retyping it. */
  const presetLabel = customDomainSubdomainLabel(hostnamePreset);
  const nextHostname = customDomainHostname(hostnamePreset, normalizeHost(hostname));
  const nextHostnameValid =
    Boolean(nextHostname) && nextHostname.length <= 253 && HOSTNAME_RE.test(nextHostname);
  const showDomainError = domainTouched && Boolean(hostname.trim()) && !nextHostnameValid;
  const connectDescription =
    targetType === "project"
      ? presetLabel
        ? `Enter the domain you own. This reserves ${presetLabel}.yourdomain.com for your first page.`
        : "Enter the domain you own. We'll link it to your first waitlist or community."
      : targetType === "community"
        ? "Enter the domain you own. Your community will open at community.yourdomain.com."
        : "Enter the domain you own. Your waitlist will open at join.yourdomain.com.";
  const presetPrefilled = useRef(false);
  useEffect(() => {
    if (presetPrefilled.current || !presetLabel || hostname.trim() || domains.length > 0) return;
    const base = customDomainBaseDomain(hostnamePreset, activeProject?.domain ?? "");
    if (!base) return;
    presetPrefilled.current = true;
    setHostname(base);
  }, [activeProject?.domain, domains.length, hostname, hostnamePreset, presetLabel]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const connectMutation = useMutation({
    mutationFn: () =>
      connectDomain({ projectId, targetType, targetId, hostname: nextHostname }),
    onSuccess: (domain) => {
      setHostname("");
      setDomainTouched(false);
      invalidate();
      toast({
        title: domain.status === "active" ? "Domain connected" : "Domain added",
        description:
          domain.status === "active"
            ? `${domain.hostname} is live.`
            : "Add the DNS records below to finish connecting.",
        variant: "success",
      });
    },
    onError: (err) =>
      toast({
        title: "Could not connect the domain",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const refreshMutation = useMutation({
    mutationFn: (id: string) => refreshDomain(id, projectId),
    onSuccess: (domain) => {
      invalidate();
      const meta = STATUS_META[domain.status];
      toast({
        title: meta.label,
        description:
          domain.status === "active"
            ? `${domain.hostname} is live.`
            : domain.errorMessage ?? "DNS has not propagated yet, try again in a few minutes.",
        variant: domain.status === "error" ? "destructive" : "success",
      });
    },
    onError: (err) =>
      toast({
        title: "Could not check the domain",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const disconnectMutation = useMutation({
    mutationFn: (id: string) => disconnectDomain(id, projectId),
    onSuccess: () => {
      invalidate();
      toast({ title: "Domain disconnected", variant: "success" });
    },
    onError: (err) =>
      toast({
        title: "Could not disconnect the domain",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const removeConfirmed =
    !!removeTarget &&
    !!activeProject &&
    confirmName.trim() === activeProject.name.trim() &&
    confirmHost.trim().toLowerCase() === removeTarget.hostname.toLowerCase();

  const openRemoveDialog = (domain: CustomDomainRow) => {
    setRemoveTarget(domain);
    setConfirmName("");
    setConfirmHost("");
    setRemoveError(null);
  };

  const closeRemoveDialog = () => {
    setRemoveTarget(null);
    setConfirmName("");
    setConfirmHost("");
    setRemoveError(null);
  };

  const handleRemove = () => {
    if (!removeTarget) return;
    if (!removeConfirmed) {
      setRemoveError("Enter the workspace name and domain exactly as shown to confirm.");
      return;
    }
    disconnectMutation.mutate(removeTarget.id, {
      onSuccess: () => closeRemoveDialog(),
      onError: (err) =>
        setRemoveError(err instanceof Error ? err.message : "Could not remove the domain"),
    });
  };

  if (isLoading) {
    return (
      <section className="w-full">
        <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
          {title}
        </h2>
        <div className="mt-3">
          <ListSkeleton rows={2} />
        </div>
      </section>
    );
  }

  if (isError || data?.configured === false) {
    return (
      <div className="flex items-start gap-3 rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] px-[12px] py-[12px]">
        <Globe2 size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-fg-muted" />
        <p className="text-[12px] leading-relaxed text-fg-warm">
          Custom domains aren't available right now. Please try again in a little while.
        </p>
      </div>
    );
  }

  if (!canConnect && domains.length === 0) {
    if (suppressUpgrade) return null;
    return (
      <section className="w-full">
        <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
          {title}
        </h2>
        <div className="mt-3">
          <DomainsUpgradeNotice />
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="w-full">
        <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
          {title}
        </h2>
        <div className="mt-1.5 divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
          {domains.map((domain) => (
            <article key={domain.id} className="py-4">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-surface-hover text-fg-muted">
                  <Globe2 size={15} strokeWidth={1.8} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-[13.5px] font-semibold text-foreground">
                      {domain.hostname}
                    </p>
                    <DomainStatusTag status={domain.status} />
                  </div>
                  <p className="mt-1 text-[12px] font-[450] leading-relaxed text-fg-warm">
                    {targetType === "project"
                      ? "Reserved for this workspace, we'll link it when your first page is ready."
                      : "Serves this page from your own domain."}
                  </p>
                  {domain.errorMessage && (
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-danger">
                      {domain.errorMessage}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {domain.status !== "active" && (
                    <Button
                      design="pill-secondary"
                      size="xs"
                      disabled={refreshMutation.isPending || disconnectMutation.isPending}
                      isLoading={
                        refreshMutation.isPending && refreshMutation.variables === domain.id
                      }
                      onClick={() => refreshMutation.mutate(domain.id)}
                    >
                      Check again
                    </Button>
                  )}
                  <Button
                    design="pill-ghost"
                    size="xs"
                    className="text-fg-muted hover:bg-danger/10 hover:text-danger"
                    disabled={refreshMutation.isPending || disconnectMutation.isPending}
                    onClick={() => openRemoveDialog(domain)}
                  >
                    Remove
                  </Button>
                </div>
              </div>
              {domain.status !== "active" && <DnsRecords domain={domain} />}
            </article>
          ))}

          {canConnect && (
            <div className="py-4">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[hsl(var(--brand-muted))] text-[hsl(var(--brand))]">
                  <Globe2 size={15} strokeWidth={1.8} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-[13.5px] font-semibold leading-tight text-foreground">
                      {domains.length === 0 ? "Connect your domain" : "Add another domain"}
                    </p>
                    <Badge tone="success" className="gap-1">
                      <ShieldCheck size={10} strokeWidth={2.2} />
                      HTTPS
                    </Badge>
                  </div>
                  <p className="mt-1 text-[12px] font-[450] leading-relaxed text-fg-warm">
                    {connectDescription}
                  </p>
                </div>
              </div>

              <form
                className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!nextHostnameValid) {
                    setDomainTouched(true);
                    return;
                  }
                  connectMutation.mutate();
                }}
              >
                <TextInput
                  value={hostname}
                  size="md"
                  className="min-w-0 flex-1"
                  prefix={presetLabel ? `${presetLabel}.` : undefined}
                  placeholder={targetType === "project" ? "acme.com" : "yourdomain.com"}
                  aria-label="Custom domain"
                  error={showDomainError}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  inputMode="url"
                  onChange={(event) => setHostname(event.target.value)}
                  onBlur={() => {
                    setDomainTouched(true);
                    if (hostname.trim()) setHostname(normalizeHost(hostname));
                  }}
                />
                <Button
                  design="pill"
                  size="md"
                  type="submit"
                  className="max-sm:w-full"
                  disabled={!hostname.trim() || connectMutation.isPending}
                  isLoading={connectMutation.isPending}
                >
                  Connect
                </Button>
              </form>

              <div className="mt-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <p
                  className={cn(
                    "text-[11.5px] leading-snug",
                    showDomainError ? "text-danger" : "text-fg-faint",
                  )}
                >
                  {showDomainError
                    ? "Enter a valid domain like acme.com."
                    : "You'll add a DNS record at your provider after connecting."}
                </p>
                {nextHostnameValid && (
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-fg-muted">
                    <ShieldCheck
                      size={11}
                      strokeWidth={2}
                      className="shrink-0 text-[hsl(var(--success))]"
                    />
                    <span className="truncate">{nextHostname}</span>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {removeTarget && (
        <ModalCard
          open
          onClose={() => {
            if (!disconnectMutation.isPending) closeRemoveDialog();
          }}
          title="Remove domain"
          description={`This disconnects ${removeTarget.hostname} from this page. Enter the workspace name and the domain to confirm.`}
          footer={
            <>
              <Button
                design="pill-ghost"
                size="sm"
                type="button"
                disabled={disconnectMutation.isPending}
                onClick={closeRemoveDialog}
              >
                Cancel
              </Button>
              <Button
                design="pill-destructive"
                size="sm"
                type="submit"
                form={removeFormId}
                disabled={!removeConfirmed || disconnectMutation.isPending}
                isLoading={disconnectMutation.isPending}
              >
                Remove domain
              </Button>
            </>
          }
        >
          <form
            id={removeFormId}
            onSubmit={(event) => {
              event.preventDefault();
              handleRemove();
            }}
            className="space-y-3"
          >
            <label className="block space-y-1.5">
              <span className="text-[12.5px] font-medium text-fg-strong">Workspace name</span>
              <TextInput
                value={confirmName}
                onChange={(event) => setConfirmName(event.target.value)}
                placeholder={activeProject?.name ?? "Workspace name"}
                size="sm"
                className="w-full"
                autoComplete="off"
                autoFocus
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[12.5px] font-medium text-fg-strong">Domain</span>
              <TextInput
                value={confirmHost}
                onChange={(event) => setConfirmHost(event.target.value)}
                placeholder={removeTarget.hostname}
                size="sm"
                className="w-full"
                autoComplete="off"
              />
            </label>
            {removeError && <p className="text-[12px] text-danger">{removeError}</p>}
          </form>
        </ModalCard>
      )}
    </>
  );
}
