import { useCallback, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Github, LoaderCircle } from "lucide-react";
import type { CodeStatus } from "@shared/rocko-code/types";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import {
  EmptyState,
  FIELD_LABEL,
  HeroHeading,
  MICRO_LABEL,
  PageShell,
} from "@/components/rocko";
import { CodeRequestError, loadCodeStatus } from "./code-api";
import { useRepoImport } from "../workspace/use-repo-import";

/**
 * Open a new workspace. Rocko Code works on Git repositories, so this page
 * takes a repository URL (and optionally a branch) and clones it into a
 * sandbox the user can edit, run and ship from.
 */
export function CodeNewPage({ onSignIn }: { onSignIn?: () => void } = {}) {
  const [, navigate] = useLocation();
  const [status, setStatus] = useState<CodeStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(false);
  const {
    url,
    setUrl,
    branch,
    setBranch,
    busy,
    error,
    setError,
    sandboxError,
    submit,
  } = useRepoImport((workspace) => navigate(`/build/code/${workspace.id}`));

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const nextStatus = await loadCodeStatus();
        if (!active) return;
        setStatus(nextStatus);
      } catch (loadError) {
        if (!active) return;
        if (loadError instanceof CodeRequestError && loadError.status === 401) {
          setNeedsAuth(true);
        }
      } finally {
        if (active) setLoadingStatus(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const signIn = onSignIn ?? (() => navigate("/auth/login"));

  const importRepo = useCallback(async () => {
    await submit();
  }, [submit]);

  const ready = Boolean(status?.enabled);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="narrow" className="pb-24">
        <button
          type="button"
          onClick={() => navigate("/build/code")}
          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--rocko-muted)] transition-colors hover:text-[var(--rocko-fg)]"
        >
          <ArrowLeft className="size-3.5" strokeWidth={2} />
          All workspaces
        </button>

        <div className="mt-6">
          <span className={MICRO_LABEL}>New workspace</span>
          <HeroHeading className="mt-2">Open a repository.</HeroHeading>
          <p className="mt-2 max-w-[480px] text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
            Rocko clones the repository into an isolated sandbox. Edit the files,
            run the app, use a real shell and ship a pull request.
          </p>
        </div>

        {needsAuth ? (
          <EmptyState
            icon={Github}
            title="Sign in to open a workspace"
            body="Your repositories live on your account."
            action={
              <Button type="button" size="sm" onClick={signIn}>
                Sign in
              </Button>
            }
            className="mt-8"
          />
        ) : !loadingStatus && !ready ? (
          <EmptyState
            icon={Github}
            title="Rocko Code is unavailable"
            body="This deployment does not have the Rocko Code runtime configured."
            action={
              <Button
                type="button"
                size="sm"
                design="outline"
                onClick={() => navigate("/build/code")}
              >
                Back to Code
              </Button>
            }
            className="mt-8"
          />
        ) : (
          <form
            className="mt-7 space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              void importRepo();
            }}
          >
            {sandboxError && (
              <p className="rounded-[8px] border border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-warning-text)]">
                {sandboxError}
              </p>
            )}
            <div>
              <label htmlFor="code-repo-url" className={FIELD_LABEL}>
                GitHub repository
              </label>
              <div className="relative">
                <Github
                  aria-hidden
                  className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--rocko-faint)]"
                  strokeWidth={1.8}
                />
                <TextInput
                  id="code-repo-url"
                  autoFocus
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="https://github.com/owner/repo"
                  aria-label="GitHub repository URL"
                  size="md"
                  className="pl-8"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  error={Boolean(error)}
                />
              </div>
              {error && (
                <p className="mt-1.5 text-[11.5px] text-[var(--rocko-danger-text)]">
                  {error}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="code-repo-branch" className={FIELD_LABEL}>
                Branch <span className="text-[var(--rocko-faint)]">(optional)</span>
              </label>
              <TextInput
                id="code-repo-branch"
                value={branch}
                onChange={(event) => setBranch(event.target.value)}
                placeholder="Defaults to the repository branch"
                aria-label="Branch"
                size="md"
                disabled={busy}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="submit"
                size="sm"
                isLoading={busy}
                disabled={!url.trim() || busy}
              >
                {busy ? (
                  <LoaderCircle className="animate-spin" strokeWidth={2} />
                ) : (
                  <Github className="size-3.5" strokeWidth={2} />
                )}
                Clone repository
              </Button>
              <Button
                type="button"
                size="sm"
                design="ghost"
                onClick={() => navigate("/build/code")}
              >
                Pick from GitHub
              </Button>
            </div>
          </form>
        )}
      </PageShell>
    </div>
  );
}
