import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  Check,
  ExternalLink,
  FileText,
  GitBranch,
  Globe,
  Monitor,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { Button, IconButton } from "@/components/button";
import { TextInput, Textarea } from "@/components/text-input";
import {
  Card,
  FIELD_LABEL,
  MICRO_LABEL,
  PageShell,
  StatusPill,
  TagChip,
} from "@/components/rocko";
import { cn } from "@/lib/utils";
import {
  appHostname,
  deleteConnectedApp,
  getConnectedApp,
  updateConnectedApp,
  type ConnectedApp,
} from "./apps-data";

type Pane = "preview" | "writeup" | "git";

const TABS: { id: Pane; label: string; icon: typeof Monitor }[] = [
  { id: "preview", label: "Preview", icon: Monitor },
  { id: "writeup", label: "Write-up", icon: FileText },
  { id: "git", label: "Git", icon: GitBranch },
];

const TAB_CLASS =
  "flex h-[32px] shrink-0 items-center gap-[7px] rounded-[9px] border px-[10px] text-[12.5px] font-normal leading-[16px] transition-colors duration-150";

export function ConnectedAppPage({ appId }: { appId: string }) {
  const [, navigate] = useLocation();
  const [app, setApp] = useState<ConnectedApp | null>(() => getConnectedApp(appId));
  const [pane, setPane] = useState<Pane>("preview");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(app?.name ?? "");
  const [url, setUrl] = useState(app?.url ?? "");
  const [description, setDescription] = useState(app?.description ?? "");
  const [repoUrl, setRepoUrl] = useState(app?.repoUrl ?? "");
  const [branch, setBranch] = useState(app?.branch ?? "main");
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    setApp(getConnectedApp(appId));
  }, [appId]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 1_600);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const frameUrl = useMemo(() => app?.url ?? "", [app?.url]);

  if (!app) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center px-4 text-center">
        <div>
          <p className="text-[15px] font-medium text-[var(--rocko-fg)]">App unavailable</p>
          <p className="mt-1 text-[12.5px] text-[var(--rocko-muted)]">
            This connected app no longer exists.
          </p>
          <Button
            type="button"
            size="sm"
            className="mt-4"
            onClick={() => navigate("/build/apps")}
          >
            Back to apps
          </Button>
        </div>
      </div>
    );
  }

  const save = () => {
    const next = updateConnectedApp(app.id, {
      name,
      url,
      description,
      repoUrl,
      branch,
    });
    if (next) setApp(next);
    setEditing(false);
    setSaved(true);
  };

  const remove = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    deleteConnectedApp(app.id);
    navigate("/build/apps");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageShell width="wide" className="pb-16">
        <button
          type="button"
          onClick={() => navigate("/build/apps")}
          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--rocko-muted)] transition-colors hover:text-[var(--rocko-fg)]"
        >
          <ArrowLeft className="size-3.5" strokeWidth={2} />
          All apps
        </button>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
              <Globe className="size-[18px]" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h1 className="min-w-0 truncate text-[16px] font-medium leading-tight text-[var(--rocko-fg)]">
                {app.name}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <TagChip>{appHostname(app.url)}</TagChip>
                <StatusPill tone="success">Connected</StatusPill>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              design="outline"
              onClick={() => setEditing((current) => !current)}
            >
              {editing ? "Close" : "Edit"}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => window.open(app.url, "_blank", "noopener,noreferrer")}
            >
              <ExternalLink className="size-3.5" strokeWidth={2} />
              Open app
            </Button>
            <Button
              type="button"
              size="sm"
              design={confirmDelete ? "destructive" : "ghost"}
              onClick={remove}
              onBlur={() => setConfirmDelete(false)}
            >
              <Trash2 className="size-3.5" strokeWidth={2} />
              {confirmDelete ? "Confirm delete" : "Delete"}
            </Button>
          </div>
        </div>

        {editing && (
          <Card className="mt-5 p-4">
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                save();
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="edit-name" className={FIELD_LABEL}>
                    Name
                  </label>
                  <TextInput
                    id="edit-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    size="sm"
                    aria-label="App name"
                  />
                </div>
                <div>
                  <label htmlFor="edit-url" className={FIELD_LABEL}>
                    App URL
                  </label>
                  <TextInput
                    id="edit-url"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    size="sm"
                    aria-label="App URL"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm">
                  <Save className="size-3.5" strokeWidth={2} />
                  Save changes
                </Button>
              </div>
            </form>
          </Card>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-1.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = pane === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPane(tab.id)}
                aria-pressed={active}
                className={cn(
                  TAB_CLASS,
                  active
                    ? "border-[var(--rocko-border)] bg-[var(--rocko-fill)] text-[var(--rocko-fg)]"
                    : "border-[var(--rocko-border)] bg-[var(--rocko-bg)] text-[var(--rocko-fg)] hover:bg-[var(--rocko-hover-fill)]",
                )}
              >
                <Icon className="size-3.5 shrink-0" strokeWidth={1.8} />
                {tab.label}
              </button>
            );
          })}
        </div>

        <Card className="mt-3 overflow-hidden">
          {pane === "preview" && (
            <div className="flex min-h-[520px] flex-col">
              <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--rocko-hairline)] px-3">
                <span className="flex min-w-0 flex-1 items-center gap-2 rounded-[8px] bg-[var(--rocko-fill)] px-2.5 py-1.5">
                  <Globe className="size-3 shrink-0 text-[var(--rocko-faint)]" strokeWidth={1.8} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--rocko-faint)]">
                    {frameUrl}
                  </span>
                </span>
                <IconButton
                  design="ghost"
                  size="xs"
                  aria-label="Reload preview"
                  onClick={() => setNonce((current) => current + 1)}
                >
                  <RefreshCw className="size-3.5" strokeWidth={1.8} />
                </IconButton>
                <IconButton
                  design="ghost"
                  size="xs"
                  aria-label="Open preview in a new tab"
                  onClick={() => window.open(frameUrl, "_blank", "noopener,noreferrer")}
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.8} />
                </IconButton>
              </div>
              <div className="min-h-0 flex-1 bg-[var(--rocko-fill)]">
                <iframe
                  key={nonce}
                  src={frameUrl}
                  title={`${app.name} preview`}
                  className="h-[520px] w-full border-0 bg-[var(--rocko-bg)]"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                  referrerPolicy="no-referrer"
                />
              </div>
            </div>
          )}

          {pane === "writeup" && (
            <div className="p-4">
              <p className={MICRO_LABEL}>Write-up</p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--rocko-muted)]">
                Describe what this app does, who it serves and what to work on next.
              </p>
              <Textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Write up this app when you are ready…"
                rows={10}
                className="mt-3"
              />
              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="text-[10.5px] text-[var(--rocko-faint)]">
                  Saved to this workspace
                </span>
                <div className="flex items-center gap-2">
                  {saved && (
                    <span className="flex items-center gap-1 text-[11px] text-[var(--rocko-success-text)]">
                      <Check className="size-3.5" strokeWidth={2.2} />
                      Saved
                    </span>
                  )}
                  <Button type="button" size="sm" onClick={save}>
                    <Save className="size-3.5" strokeWidth={2} />
                    Save write-up
                  </Button>
                </div>
              </div>
            </div>
          )}

          {pane === "git" && (
            <div className="p-4">
              <p className={MICRO_LABEL}>Git</p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--rocko-muted)]">
                Point the workspace at a repository. The git panel will use this branch
                when the app is written up.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="repo-url" className={FIELD_LABEL}>
                    Repository URL
                  </label>
                  <TextInput
                    id="repo-url"
                    value={repoUrl}
                    onChange={(event) => setRepoUrl(event.target.value)}
                    placeholder="https://github.com/org/repo"
                    size="sm"
                  />
                </div>
                <div>
                  <label htmlFor="repo-branch" className={FIELD_LABEL}>
                    Branch
                  </label>
                  <TextInput
                    id="repo-branch"
                    value={branch}
                    onChange={(event) => setBranch(event.target.value)}
                    placeholder="main"
                    size="sm"
                  />
                </div>
                <div className="flex items-end">
                  <Button type="button" size="sm" onClick={save} className="w-full sm:w-auto">
                    <Save className="size-3.5" strokeWidth={2} />
                    Save git settings
                  </Button>
                </div>
              </div>
              <div className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-dashed border-[var(--rocko-line-strong)] px-3 py-3">
                <GitBranch className="mt-0.5 size-3.5 shrink-0 text-[var(--rocko-faint)]" strokeWidth={1.8} />
                <p className="text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                  {repoUrl
                    ? `Prepared for ${repoUrl} on ${branch || "main"}.`
                    : "No repository connected yet. You can add it later."}
                </p>
              </div>
            </div>
          )}
        </Card>
      </PageShell>
    </div>
  );
}
