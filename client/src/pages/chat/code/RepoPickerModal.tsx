import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  GitBranch,
  Github,
  Lock,
  X,
} from "lucide-react";
import type {
  CodeWorkspace,
  GitHubBranch,
  GitHubRepo,
} from "@shared/rocko-code/types";
import { Button, IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { TagChip, RockoModal } from "@/components/rocko";
import {
  createCodeWorkspace,
  loadBranches,
} from "./code-api";

function formatUpdated(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function RepoPickerModal({
  open,
  repos,
  loading,
  onClose,
  onCreated,
}: {
  open: boolean;
  repos: GitHubRepo[];
  loading: boolean;
  onClose: () => void;
  onCreated: (workspace: CodeWorkspace) => void;
}) {
  const [step, setStep] = useState<"repo" | "branch">("repo");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<GitHubRepo | null>(null);
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [branch, setBranch] = useState("");
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setStep("repo");
      setQuery("");
      setSelected(null);
      setBranches([]);
      setBranch("");
      setError(null);
      setCreating(false);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = needle
      ? repos.filter(
          (repo) =>
            repo.fullName.toLowerCase().includes(needle) ||
            (repo.description ?? "").toLowerCase().includes(needle) ||
            (repo.language ?? "").toLowerCase().includes(needle),
        )
      : repos;
    return list.slice(0, 80);
  }, [query, repos]);

  const chooseRepo = async (repo: GitHubRepo) => {
    setSelected(repo);
    setStep("branch");
    setBranch(repo.defaultBranch);
    setLoadingBranches(true);
    setError(null);
    try {
      const payload = await loadBranches(repo.owner, repo.name);
      setBranches(payload.branches);
      setBranch(
        payload.branches.some((entry) => entry.name === repo.defaultBranch)
          ? repo.defaultBranch
          : payload.branches[0]?.name ?? repo.defaultBranch,
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load branches.");
    } finally {
      setLoadingBranches(false);
    }
  };

  const start = async () => {
    if (!selected || !branch || creating) return;
    setCreating(true);
    setError(null);
    try {
      const payload = await createCodeWorkspace(selected.fullName, branch);
      onCreated(payload.workspace);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create the workspace.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <RockoModal
      open={open}
      onClose={onClose}
      labelledBy="repo-picker-title"
      className="max-w-[600px] p-0"
    >
      <div className="flex items-center gap-2 border-b border-[var(--rocko-hairline)] px-4 py-3">
        {step === "branch" ? (
          <IconButton
            design="ghost"
            size="xs"
            aria-label="Back to repositories"
            onClick={() => {
              setStep("repo");
              setError(null);
            }}
          >
            <ArrowLeft className="size-3.5" strokeWidth={2} />
          </IconButton>
        ) : (
          <Github className="size-4 shrink-0 text-[var(--rocko-faint)]" strokeWidth={1.8} />
        )}
        <div className="min-w-0 flex-1">
          <h2 id="repo-picker-title" className="text-[14px] font-medium leading-tight text-[var(--rocko-fg)]">
            {step === "repo" ? "Choose a repository" : selected?.fullName}
          </h2>
          <p className="mt-0.5 truncate text-[11.5px] text-[var(--rocko-muted)]">
            {step === "repo"
              ? "Rocko Code clones the branch into an isolated sandbox."
              : "Pick the branch Rocko Code should work on."}
          </p>
        </div>
        <IconButton design="ghost" size="xs" aria-label="Close" onClick={onClose}>
          <X className="size-3.5" strokeWidth={2} />
        </IconButton>
      </div>

      {step === "repo" ? (
        <>
          <div className="border-b border-[var(--rocko-hairline)] px-3 py-2.5">
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search repositories"
              autoFocus
            />
          </div>
          <div className="max-h-[52vh] overflow-y-auto overscroll-contain p-1.5">
            {loading ? (
              <p className="px-3 py-8 text-center text-[12.5px] text-[var(--rocko-muted)]">
                Loading repositories…
              </p>
            ) : filtered.length === 0 ? (
              <p className="px-3 py-8 text-center text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
                {repos.length === 0
                  ? "No repositories are available. Install the Rocko Code app on GitHub and grant access to a repository."
                  : "No repositories match that search."}
              </p>
            ) : (
              <ul className="space-y-0.5">
                {filtered.map((repo) => (
                  <li key={repo.id}>
                    <button
                      type="button"
                      onClick={() => void chooseRepo(repo)}
                      className="flex w-full min-w-0 items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
                    >
                      {repo.ownerAvatarUrl ? (
                        <img
                          src={repo.ownerAvatarUrl}
                          alt=""
                          aria-hidden
                          className="mt-0.5 size-6 shrink-0 rounded-[6px] object-cover"
                        />
                      ) : (
                        <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-[6px] bg-[var(--rocko-fill)] text-[var(--rocko-muted)]">
                          <Github className="size-3.5" strokeWidth={1.8} />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
                            {repo.fullName}
                          </span>
                          {repo.private && (
                            <TagChip>
                              <span className="flex items-center gap-0.5">
                                <Lock className="size-2.5" strokeWidth={2} /> Private
                              </span>
                            </TagChip>
                          )}
                        </span>
                        {repo.description && (
                          <span className="mt-0.5 block truncate text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
                            {repo.description}
                          </span>
                        )}
                        <span className="mt-1 flex items-center gap-2 text-[10.5px] text-[var(--rocko-faint)]">
                          {repo.language && <span>{repo.language}</span>}
                          {repo.updatedAt && <span>Updated {formatUpdated(repo.updatedAt)}</span>}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="max-h-[52vh] overflow-y-auto overscroll-contain p-1.5">
            {loadingBranches ? (
              <p className="px-3 py-8 text-center text-[12.5px] text-[var(--rocko-muted)]">
                Loading branches…
              </p>
            ) : (
              <ul className="space-y-0.5">
                {branches.map((entry) => (
                  <li key={entry.name}>
                    <button
                      type="button"
                      onClick={() => setBranch(entry.name)}
                      className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
                    >
                      <GitBranch className="size-3.5 shrink-0 text-[var(--rocko-faint)]" strokeWidth={1.8} />
                      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--rocko-ink-soft)]">
                        {entry.name}
                      </span>
                      {entry.name === branch && (
                        <Check className="size-3.5 shrink-0 text-[var(--rocko-fg)]" strokeWidth={2.4} />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--rocko-hairline)] px-3 py-2.5">
            <span className="truncate text-[11.5px] text-[var(--rocko-muted)]">
              {branch ? `Branch: ${branch}` : "Choose a branch"}
            </span>
            <Button
              type="button"
              size="sm"
              isLoading={creating}
              disabled={!branch || loadingBranches}
              onClick={() => void start()}
            >
              Start coding
            </Button>
          </div>
        </>
      )}

      {error && (
        <p className="border-t border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-4 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
          {error}
        </p>
      )}
    </RockoModal>
  );
}
