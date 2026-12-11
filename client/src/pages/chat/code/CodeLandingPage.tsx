import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { AnimatePresence } from "framer-motion";
import {
  Code2,
  FolderGit2,
  GitBranch,
  Github,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  CodeStatus,
  CodeWorkspace,
  GitHubRepo,
} from "@shared/rocko-code/types";
import { useUser } from "@/hooks/use-user";
import { Button, IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import {
  Card,
  CardGrid,
  CountPill,
  EmptyState,
  MotionItem,
  PageShell,
  PageTitle,
  SectionHeading,
  StatusPill,
  TagChip,
} from "@/components/rocko";
import { cn } from "@/lib/utils";
import {
  CodeRequestError,
  createCodeWorkspaceFromUrl,
  deleteCodeWorkspace,
  loadCodeStatus,
  loadCodeWorkspaces,
  loadGitHubRepos,
} from "./code-api";
import { GitHubConnectCard } from "./GitHubConnectCard";
import { RepoPickerModal } from "./RepoPickerModal";

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = Date.now();
  const diff = now - date.getTime();
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function workspaceTone(status: CodeWorkspace["status"]) {
  if (status === "ready") return "success" as const;
  if (status === "error") return "danger" as const;
  if (status === "sleeping") return "info" as const;
  return "warning" as const;
}

function workspaceLabel(status: CodeWorkspace["status"]): string {
  switch (status) {
    case "creating":
      return "Preparing";
    case "cloning":
      return "Cloning";
    case "starting":
      return "Starting";
    case "ready":
      return "Ready";
    case "sleeping":
      return "Sleeping";
    case "error":
      return "Needs attention";
    default:
      return status;
  }
}

function WorkspaceCard({
  workspace,
  confirming,
  onOpen,
  onDelete,
  onCancel,
}: {
  workspace: CodeWorkspace;
  confirming: boolean;
  onOpen: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <Card>
      <div className="flex flex-1 items-start gap-2.5 p-3.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
          <FolderGit2 className="size-[17px]" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onOpen} className="block w-full text-left">
            <span className="flex min-w-0 items-start justify-between gap-2">
              <h3 className="min-w-0 truncate text-[13.5px] font-medium leading-[1.35] text-[var(--rocko-ink-soft)]">
                {workspace.repoFullName}
              </h3>
              <span className="shrink-0 text-[10.5px] tabular-nums leading-[1.5] text-[var(--rocko-faint)]">
                {formatWhen(workspace.updatedAt)}
              </span>
            </span>
          </button>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
            <TagChip>
              <span className="flex items-center gap-1">
                <GitBranch className="size-2.5" strokeWidth={2} />
                {workspace.branch}
              </span>
            </TagChip>
            <StatusPill tone={workspaceTone(workspace.status)}>
              {workspaceLabel(workspace.status)}
            </StatusPill>
          </div>
          {(workspace.lastError || workspace.statusDetail) && (
            <p className="mt-2 truncate text-[11.5px] text-[var(--rocko-faint)]">
              {workspace.lastError || workspace.statusDetail}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center">
          {confirming ? (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={onDelete}
                className="h-7 rounded-[8px] bg-[var(--rocko-danger-tint)] px-2 text-[11px] font-medium text-[var(--rocko-danger-text)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-danger)_15%,transparent)]"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="h-7 rounded-[8px] px-1.5 text-[11px] text-[var(--rocko-muted)] transition-colors hover:bg-[var(--rocko-hover-fill)]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <IconButton
              design="ghost"
              size="xs"
              aria-label={`Delete ${workspace.repoFullName}`}
              className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100"
              onClick={onDelete}
            >
              <Trash2 className="size-3.5" strokeWidth={1.8} />
            </IconButton>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="flex items-center justify-between border-t border-[var(--rocko-hairline)] px-3.5 py-2 text-left text-[11.5px] text-[var(--rocko-muted)] transition-colors hover:bg-[var(--rocko-hover-fill)]"
      >
        <span className="truncate">
          {workspace.status === "error"
            ? "Open to retry"
            : workspace.status === "ready"
              ? "Continue coding"
              : "Open workspace"}
        </span>
        <Code2 className="size-3.5 text-[var(--rocko-ghost)]" strokeWidth={1.8} />
      </button>
    </Card>
  );
}

export function CodeLandingPage({ onSignIn }: { onSignIn?: () => void } = {}) {
  const [, navigate] = useLocation();
  const search = useSearch();
  const [status, setStatus] = useState<CodeStatus | null>(null);
  const [workspaces, setWorkspaces] = useState<CodeWorkspace[]>([]);
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [repoUrl, setRepoUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const { data: user } = useUser();

  const githubResult = useMemo(
    () => new URLSearchParams(search).get("github"),
    [search],
  );
  const brief = useMemo(
    () => new URLSearchParams(search).get("brief")?.trim() ?? "",
    [search],
  );

  const refresh = useCallback(async (loadRepos = false) => {
    try {
      const [nextStatus, nextWorkspaces] = await Promise.all([
        loadCodeStatus(),
        loadCodeWorkspaces(),
      ]);
      setStatus(nextStatus);
      setWorkspaces(nextWorkspaces.workspaces);
      setNeedsAuth(false);
      setError(null);
      if (loadRepos && nextStatus.installations.length > 0) {
        setLoadingRepos(true);
        try {
          const payload = await loadGitHubRepos();
          setRepos(payload.repos);
        } catch (repoError) {
          setError(
            repoError instanceof Error
              ? repoError.message
              : "Could not load repositories.",
          );
        } finally {
          setLoadingRepos(false);
        }
      }
    } catch (loadError) {
      if (loadError instanceof CodeRequestError && loadError.status === 401) {
        setNeedsAuth(true);
        setError(null);
      } else {
        setError(
          loadError instanceof CodeRequestError
            ? loadError.message
            : "Could not load Rocko Code.",
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh(githubResult === "connected");
  }, [githubResult, refresh]);

  useEffect(() => {
    if (!user?.id || !needsAuth) return;
    setNeedsAuth(false);
    void refresh(true);
  }, [needsAuth, refresh, user?.id]);

  useEffect(() => {
    if (githubResult !== "connected") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("github");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", url.toString());
  }, [githubResult]);

  const openPicker = async () => {
    if (!status?.installations.length) {
      window.location.assign("/api/code/github/connect");
      return;
    }
    setPickerOpen(true);
    if (repos.length > 0) return;
    setLoadingRepos(true);
    try {
      const payload = await loadGitHubRepos();
      setRepos(payload.repos);
    } catch (repoError) {
      setError(
        repoError instanceof Error
          ? repoError.message
          : "Could not load repositories.",
      );
    } finally {
      setLoadingRepos(false);
    }
  };

  const connect = () => {
    setConnecting(true);
    window.location.assign("/api/code/github/connect");
  };

  const importRepo = async () => {
    const value = repoUrl.trim();
    if (!value || importing) return;
    setImporting(true);
    setError(null);
    try {
      const payload = await createCodeWorkspaceFromUrl(value);
      navigate(workspaceHref(payload.workspace.id));
    } catch (importError) {
      setError(
        importError instanceof Error
          ? importError.message
          : "Could not open that repository.",
      );
      setImporting(false);
    }
  };

  const removeWorkspace = async (workspace: CodeWorkspace) => {
    try {
      await deleteCodeWorkspace(workspace.id);
      setWorkspaces((current) =>
        current.filter((entry) => entry.id !== workspace.id),
      );
      setConfirmId(null);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete the workspace.",
      );
    }
  };

  const workspaceHref = (id: string) => {
    const query = new URLSearchParams();
    if (brief) query.set("brief", brief);
    return query.size > 0 ? `/build/code/${id}?${query.toString()}` : `/build/code/${id}`;
  };

  const sorted = useMemo(
    () =>
      [...workspaces].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      ),
    [workspaces],
  );


  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="wide" className="pb-20">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <PageTitle title="Code" />
            <p className="mt-1 max-w-[480px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Open a repository and work on a branch with Rocko Code: edit files,
              run the app, drive a real shell and ship a pull request.
            </p>
          </div>
          {!needsAuth ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                design="outline"
                onClick={() => void openPicker()}
                disabled={!status || !status.githubConfigured}
              >
                <Github className="size-3.5" strokeWidth={2} />
                Connect repository
              </Button>
            </div>
          ) : null}
        </div>

        {!needsAuth ? (
          <form
            className="mt-5 flex flex-col gap-2 rounded-[14px] border border-[var(--rocko-border)] bg-[var(--rocko-bg)] p-2.5 sm:flex-row sm:items-center"
            onSubmit={(event) => {
              event.preventDefault();
              void importRepo();
            }}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
              <Github
                className="size-4 shrink-0 text-[var(--rocko-faint)]"
                strokeWidth={1.8}
              />
              <TextInput
                value={repoUrl}
                onChange={(event) => setRepoUrl(event.target.value)}
                placeholder="Paste a GitHub repo URL — https://github.com/owner/repo"
                aria-label="GitHub repository URL"
                size="sm"
                variant="ghost"
                className="min-w-0 flex-1 px-0"
                autoComplete="off"
                spellCheck={false}
                disabled={importing}
              />
            </div>
            <Button
              type="submit"
              size="sm"
              isLoading={importing}
              disabled={!repoUrl.trim() || importing}
              className="shrink-0"
            >
              <FolderGit2 className="size-3.5" strokeWidth={2} />
              Clone repository
            </Button>
          </form>
        ) : null}

        {status && status.installations.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--rocko-muted)]">
            <span className="inline-flex size-1.5 rounded-full bg-[var(--rocko-success)]" />
            <span>GitHub connected</span>
            {status.installations.map((installation) => (
              <span
                key={installation.installationId}
                className="inline-flex items-center gap-1"
              >
                {installation.avatarUrl ? (
                  <img
                    src={installation.avatarUrl}
                    alt=""
                    aria-hidden
                    className="size-4 rounded-full object-cover"
                  />
                ) : null}
                <span className="font-medium text-[var(--rocko-mid)]">
                  {installation.accountLogin}
                </span>
              </span>
            ))}
            {status.manageUrl && (
              <a
                href={status.manageUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[var(--rocko-mid)] underline decoration-[var(--rocko-ghost)] underline-offset-2 hover:text-[var(--rocko-fg)]"
              >
                Manage access
              </a>
            )}
          </div>
        )}

        {githubResult === "error" && (
          <p className="mt-4 rounded-[10px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[12px] text-[var(--rocko-danger-text)]">
            GitHub could not finish connecting. Start from Code and try again.
          </p>
        )}
        {error && (
          <p className="mt-4 rounded-[10px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[12px] text-[var(--rocko-danger-text)]">
            {error}
          </p>
        )}

        {brief ? (
          <div className="mt-5 rounded-[14px] border border-[var(--rocko-accent)] bg-[var(--rocko-hover-fill)] p-3.5">
            <div className="flex items-center gap-2">
              <Sparkles className="size-3.5 shrink-0 text-[var(--rocko-accent)]" strokeWidth={1.8} />
              <span className="text-[12px] font-medium text-[var(--rocko-ink-soft)]">
                Brief from Rockbot
              </span>
            </div>
            <p className="mt-2 max-h-[140px] overflow-y-auto whitespace-pre-wrap text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              {brief}
            </p>
            <p className="mt-2 text-[11px] text-[var(--rocko-faint)]">
              Open a repository and the brief is waiting in the Rocko Code agent.
            </p>
          </div>
        ) : null}

        {needsAuth ? (
          <EmptyState
            icon={Github}
            title="Sign in to use Rocko Code"
            body="Connect a repository and work on a branch with Rocko Code."
            action={
              <Button type="button" size="sm" onClick={onSignIn}>
                Sign in
              </Button>
            }
            className="mt-10"
          />
        ) : loading ? (
          <div className="mt-8 grid gap-2.5 sm:grid-cols-2">
            <div className="h-[126px] animate-pulse rounded-[16px] border border-[var(--rocko-border)] bg-[var(--rocko-hover-fill)]" />
            <div className="h-[126px] animate-pulse rounded-[16px] border border-[var(--rocko-border)] bg-[var(--rocko-hover-fill)]" />
          </div>
        ) : !status ? null : !status.enabled ? (
          <EmptyState
            icon={Code2}
            title="Rocko Code is turned off"
            body="This deployment has Rocko Code disabled. Ask the operator to enable it."
            className="mt-10"
          />
        ) : (
          <>
            {status.sandboxError ? (
              <p className="mt-5 rounded-[8px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
                {status.sandboxError}
              </p>
            ) : null}
            {!status.llmConfigured ? (
              <p className="mt-5 rounded-[8px] border border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-warning-text)]">
                Rocko Code model access needs OPENCODE_API_KEY on this
                deployment.
              </p>
            ) : null}

            <section className="mt-8">
              <SectionHeading
                title={
                  <span className="flex items-center gap-2">
                    Workspaces
                    {sorted.length > 0 && <CountPill>{sorted.length}</CountPill>}
                  </span>
                }
                action={
                  status.installations.length > 0 ? (
                    <Button
                      type="button"
                      size="xs"
                      design="outline"
                      onClick={() => void openPicker()}
                    >
                      <Github className="size-3" strokeWidth={2} />
                      Pick a repository
                    </Button>
                  ) : undefined
                }
              />
              {status.installations.length === 0 ? (
                <div className="mt-4">
                  <GitHubConnectCard
                    status={status}
                    onConnect={connect}
                    connecting={connecting}
                  />
                </div>
              ) : sorted.length === 0 ? (
                <EmptyState
                  icon={FolderGit2}
                  title="No repositories open"
                  body="Pick a repository and Rocko gets a branch to work on in an isolated sandbox."
                  action={
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void openPicker()}
                    >
                      <Plus className="size-3.5" strokeWidth={2} />
                      Pick a repository
                    </Button>
                  }
                />
              ) : (
                <CardGrid className="mt-4">
                  <AnimatePresence initial={false}>
                    {sorted.map((workspace) => (
                      <MotionItem key={workspace.id}>
                        <WorkspaceCard
                          workspace={workspace}
                          confirming={confirmId === workspace.id}
                          onOpen={() => navigate(workspaceHref(workspace.id))}
                          onDelete={() =>
                            confirmId === workspace.id
                              ? void removeWorkspace(workspace)
                              : setConfirmId(workspace.id)
                          }
                          onCancel={() => setConfirmId(null)}
                        />
                      </MotionItem>
                    ))}
                  </AnimatePresence>
                </CardGrid>
              )}
            </section>
          </>
        )}
      </PageShell>

      <RepoPickerModal
        open={pickerOpen}
        repos={repos}
        loading={loadingRepos}
        onClose={() => setPickerOpen(false)}
        onCreated={(workspace) => {
          setPickerOpen(false);
          navigate(workspaceHref(workspace.id));
        }}
      />
    </div>
  );
}
