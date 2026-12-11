import { ExternalLink, Github, Plus, ShieldCheck } from "lucide-react";
import type { CodeStatus } from "@shared/rocko-code/types";
import { Button } from "@/components/button";
import { Card, TagChip } from "@/components/rocko";

export function GitHubConnectCard({
  status,
  onConnect,
  connecting,
}: {
  status: CodeStatus;
  onConnect: () => void;
  connecting: boolean;
}) {
  const connected = status.installations.length > 0;
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-[12px] bg-[var(--rocko-fill)] text-[var(--rocko-ink-soft)]">
          <Github className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-medium leading-tight text-[var(--rocko-fg)]">
              Connect GitHub
            </h2>
            {connected && (
              <TagChip>
                <span className="flex items-center gap-1">
                  <ShieldCheck className="size-3" strokeWidth={2} /> Connected
                </span>
              </TagChip>
            )}
          </div>
          <p className="mt-1.5 max-w-[520px] text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
            Install the Rocko Code GitHub App on the repositories you want to work
            on. Rocko gets short-lived, per-repository access and never stores a
            personal token.
          </p>
          {connected && (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {status.installations.map((installation) => (
                <li
                  key={installation.installationId}
                  className="flex items-center gap-1.5 rounded-full bg-[var(--rocko-fill)] px-2 py-1 text-[11px] text-[var(--rocko-mid-soft)]"
                >
                  {installation.avatarUrl ? (
                    <img
                      src={installation.avatarUrl}
                      alt=""
                      aria-hidden
                      className="size-4 rounded-full object-cover"
                    />
                  ) : (
                    <Github className="size-3" strokeWidth={2} />
                  )}
                  {installation.accountLogin}
                </li>
              ))}
            </ul>
          )}
          {!status.githubConfigured && (
            <p className="mt-3 rounded-[8px] border border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] px-2.5 py-1.5 text-[11.5px] leading-relaxed text-[var(--rocko-warning-text)]">
              The GitHub App is not configured on this deployment yet.
            </p>
          )}
          {status.githubConfigured && !status.configured && (
            <p className="mt-3 rounded-[8px] border border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] px-2.5 py-1.5 text-[11.5px] leading-relaxed text-[var(--rocko-warning-text)]">
              The sandbox is not configured, so workspaces cannot start yet.
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              design={connected ? "outline" : "primary"}
              isLoading={connecting}
              disabled={!status.githubConfigured}
              onClick={onConnect}
            >
              {connected ? (
                <Plus className="size-3.5" strokeWidth={2} />
              ) : (
                <Github className="size-3.5" strokeWidth={2} />
              )}
              {connected ? "Add another account" : "Install on GitHub"}
            </Button>
            {connected && status.manageUrl && (
              <a
                href={status.manageUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-[8px] px-2 py-1 text-[11.5px] font-medium text-[var(--rocko-muted)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)]"
              >
                Manage access
                <ExternalLink className="size-3" strokeWidth={2} />
              </a>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
