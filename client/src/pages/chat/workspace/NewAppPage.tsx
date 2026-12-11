import { useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ArrowRight, GitBranch, Github, Sparkles } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import {
  EmptyState,
  FIELD_LABEL,
  HeroHeading,
  MICRO_LABEL,
  PageShell,
} from "@/components/rocko";
import { useRepoImport } from "./use-repo-import";

export function NewAppPage({ onSignIn }: { onSignIn?: () => void } = {}) {
  const [, navigate] = useLocation();
  const [showBranch, setShowBranch] = useState(false);
  const {
    url,
    setUrl,
    branch,
    setBranch,
    busy,
    error,
    setError,
    needsAuth,
    setNeedsAuth,
    sandboxError,
    submit,
  } = useRepoImport((workspace) => navigate(`/build/code/${workspace.id}`));

  const signIn = onSignIn ?? (() => navigate("/auth/login"));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="narrow" className="pb-24">
        <button
          type="button"
          onClick={() => navigate("/build/apps")}
          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--rocko-muted)] transition-colors hover:text-[var(--rocko-fg)]"
        >
          <ArrowLeft className="size-3.5" strokeWidth={2} />
          All projects
        </button>

        <div className="mt-6">
          <span className={MICRO_LABEL}>New project</span>
          <HeroHeading className="mt-2">Import a repository.</HeroHeading>
          <p className="mt-2 max-w-[480px] text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
            Paste a GitHub repository and Rocko clones it into an isolated sandbox.
            Pick a branch and start working on the code right here.
          </p>
        </div>

        {needsAuth ? (
          <EmptyState
            icon={Github}
            title="Sign in to import a repository"
            body="Rocko clones the repository onto your account so you can work on it from any device."
            action={
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setNeedsAuth(false);
                  signIn();
                }}
              >
                Sign in
              </Button>
            }
            className="mt-8"
          />
        ) : (
          <form
            className="mt-7 space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {sandboxError && (
              <p className="rounded-[8px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
                {sandboxError}
              </p>
            )}
            <div>
              <label htmlFor="repo-url" className={FIELD_LABEL}>
                GitHub repository
              </label>
              <div className="relative">
                <Github
                  aria-hidden
                  className="pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-[var(--rocko-faint)]"
                  strokeWidth={1.8}
                />
                <TextInput
                  id="repo-url"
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

            {showBranch ? (
              <div>
                <label htmlFor="repo-branch" className={FIELD_LABEL}>
                  Branch{" "}
                  <span className="text-[var(--rocko-faint)]">(optional)</span>
                </label>
                <div className="relative">
                  <GitBranch
                    aria-hidden
                    className="pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-[var(--rocko-faint)]"
                    strokeWidth={1.8}
                  />
                  <TextInput
                    id="repo-branch"
                    value={branch}
                    onChange={(event) => setBranch(event.target.value)}
                    placeholder="Defaults to the repository branch"
                    aria-label="Branch"
                    size="md"
                    className="pl-8"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={busy}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowBranch(true)}
                className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--rocko-muted)] transition-colors hover:text-[var(--rocko-fg)]"
              >
                <GitBranch className="size-3.5" strokeWidth={1.8} />
                Use a different branch
              </button>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="submit"
                size="sm"
                isLoading={busy}
                disabled={!url.trim() || busy}
              >
                <Github className="size-3.5" strokeWidth={2} />
                Clone repository
              </Button>
              <Button
                type="button"
                size="sm"
                design="ghost"
                onClick={() => navigate("/build/code/new")}
              >
                <Sparkles className="size-3.5" strokeWidth={2} />
                Build from a prompt
              </Button>
            </div>
          </form>
        )}

        <div className="mt-8 rounded-[14px] border border-dashed border-[var(--rocko-line-strong)] p-4">
          <p className="text-[12px] leading-relaxed text-[var(--rocko-muted)]">
            Private repository?{" "}
            <button
              type="button"
              onClick={() => navigate("/build/code")}
              className="font-medium text-[var(--rocko-fg)] underline decoration-[var(--rocko-ghost)] underline-offset-2"
            >
              Connect GitHub and pick it from your repositories
            </button>
            . Rocko requests short-lived, per-repository access.
          </p>
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--rocko-faint)]">
            <ArrowRight className="size-3" strokeWidth={2} />
            Nothing is installed on your machine — the clone runs in a sandbox.
          </p>
        </div>
      </PageShell>
    </div>
  );
}
