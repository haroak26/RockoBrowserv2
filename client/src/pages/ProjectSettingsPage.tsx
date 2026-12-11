import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Loader } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Edit01Icon } from "@hugeicons/core-free-icons";
import { ReviewPageShell } from "@/components/review/bits";
import {
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
  SettingsSaveBar,
} from "@/components/settings-ui";
import { Button } from "@/components/button";
import { ColorPicker } from "@/components/color-picker";
import { TextInput } from "@/components/text-input";
import { TextButton, TextLink } from "@/components/text-button";
import { ModalCard } from "@/components/ds";
import { SettingsPanelSkeleton } from "@/components/PageSkeleton";
import { useToast } from "@/hooks/use-toast";
import { usePlan, useUser } from "@/hooks/use-user";
import { useProject, type Project } from "@/contexts/project-context";
import { ProjectDomainsManager } from "@/components/project-domains-manager";
import { FEATURE_FLAGS, useFeatureFlag } from "@/lib/feature-flags";
import { ProjectBillingSection, ProjectUsageSection } from "@/components/project/project-billing-section";
import { BoardStacksSection } from "@/components/project/BoardStacksSection";
import { ChangelogSettingsSection } from "@/components/project/ChangelogSettingsSection";

import {
  CommunityAccessSection,
  ShareOnRockoSection,
  SocialShareSection,
} from "@/components/project/project-settings-sections";
import RewardsPage from "@/pages/RewardsPage";
import { cn } from "@/lib/utils";
import { DEFAULT_BRAND_COLOR } from "@shared/color";

const PROJECT_SETTINGS_TAB_IDS = [
  "brand",
  "domain",
  "access",
  "developer",
  "team",
  "tags",
  "changelog",
  "billing",
  "usage",
  "rewards",
  "share",
  "danger",
] as const;

type ProjectSettingsTab = (typeof PROJECT_SETTINGS_TAB_IDS)[number];

const TAB_TITLES: Record<ProjectSettingsTab, string> = {
  brand: "Brand",
  domain: "Domain",
  access: "Access",
  developer: "Dev",
  team: "Team",
  tags: "Tags",
  changelog: "Changelog",
  billing: "Billing",
  usage: "Usage",
  rewards: "Rewards",
  share: "Share",
  danger: "Danger Zone",
};

const TAB_DESCRIPTIONS: Record<ProjectSettingsTab, string> = {
  brand: "Branding for your workspace and public pages.",
  domain: "Custom domains for your public pages.",
  access: "Control who can join and what members can do.",
  developer: "API and MCP access for your workspace.",
  team: "Teammates, roles and seats for this workspace.",
  tags: "Tags filter the threads inside your board.",
  changelog: "Choose who sees your changelog and manage its tags.",
  billing: "Review your plan and billing details.",
  usage: "See waitlist, member, form field and domain usage for this workspace.",
  rewards: "Reward members automatically for bringing confirmed referrals.",
  share: "Share your workspace on Rocko or post it to socials, plus your workspace codes.",
  danger: "Irreversible workspace actions.",
};

function readProjectSettingsTab(value: string | null): ProjectSettingsTab {
  // "advanced" was the old name of the Share tab; "stacks" became "tags".
  const normalized = value === "advanced" ? "share" : value === "stacks" ? "tags" : value;
  return (PROJECT_SETTINGS_TAB_IDS as readonly string[]).includes(normalized ?? "")
    ? (normalized as ProjectSettingsTab)
    : "brand";
}

function projectInitials(name: string | null | undefined): string {
  const str = (name || "?").trim();
  const parts = str.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return str[0]?.toUpperCase() ?? "?";
}

function PageShell({
  children,
  title,
  description,
  hideBack,
}: {
  children: React.ReactNode;
  title: string;
  description: string;
  hideBack?: boolean;
}) {
  return (
    <ReviewPageShell
      title={title}
      description={description}
      back={hideBack ? undefined : { href: "/workspaces/home", label: "Back to workspace" }}
      maxWidth="max-w-3xl"
    >
      {children}
    </ReviewPageShell>
  );
}

function DeleteProjectRow({ project, userEmail }: { project: Project; userEmail: string }) {
  const [open, setOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [confirmEmail, setConfirmEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canDeleteWorkspace = useFeatureFlag(FEATURE_FLAGS.deleteWorkspace);
  const formId = useId();

  const confirmed =
    !!userEmail.trim() &&
    confirmName.trim() === project.name.trim() &&
    confirmEmail.trim().toLowerCase() === userEmail.trim().toLowerCase();

  const close = () => {
    setOpen(false);
    setConfirmName("");
    setConfirmEmail("");
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!confirmed) {
      return setError("Enter the workspace name and your account email exactly to confirm.");
    }
    setDeleting(true);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({ message: "Failed to delete workspace" }));
        throw new Error(d.message ?? "Failed to delete workspace");
      }
      try { window.localStorage.removeItem("waitimo.activeProjectId"); } catch {}
      await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({ title: "Workspace deleted", variant: "success" });
      navigate("/workspaces/home");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete workspace");
      setDeleting(false);
    }
  };

  if (!canDeleteWorkspace) return null;

  return (
    <>
      <SettingsRow
        label="Delete workspace"
        description="Permanently removes the workspace and its data."
      >
        <TextButton className="text-danger" onClick={() => setOpen(true)}>
          Delete
        </TextButton>
      </SettingsRow>

      <ModalCard
        open={open}
        onClose={() => {
          if (!deleting) close();
        }}
        title="Delete workspace"
        description="This can't be undone. Enter the workspace name and your account email to confirm."
        footer={
          <>
            <Button design="pill-ghost" size="sm" type="button" disabled={deleting} onClick={close}>
              Cancel
            </Button>
            <Button
              design="pill-destructive"
              size="sm"
              type="submit"
              form={formId}
              disabled={!confirmed || deleting}
              isLoading={deleting}
            >
              Delete workspace
            </Button>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={submit}
          className="space-y-3"
        >
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-strong">Workspace name</span>
            <TextInput
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={project.name}
              size="sm"
              className="w-full"
              autoComplete="off"
              autoFocus
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-strong">Your email</span>
            <TextInput
              type="email"
              value={confirmEmail}
              onChange={(e) => setConfirmEmail(e.target.value)}
              placeholder={userEmail || "you@example.com"}
              size="sm"
              className="w-full"
              autoComplete="off"
            />
          </label>
          {error && <p className="text-[12px] text-danger">{error}</p>}
        </form>
      </ModalCard>
    </>
  );
}

export default function ProjectSettingsPage() {
  const { activeProject: ws, projects, activeProjectId, setActiveProjectId, isLoading: projectLoading } = useProject();
  const { data: user, isLoading: userLoading } = useUser();
  const { data: planInfo } = usePlan(activeProjectId);
  const [location] = useLocation();
  const params = useParams<{ tab?: string }>();
  const pathTab = location.startsWith("/workspaces/configure/")
    ? location.slice("/workspaces/configure/".length).split("/")[0]
    : null;
  const tab = readProjectSettingsTab(params.tab ?? pathTab ?? null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canEditWorkspace = useFeatureFlag(FEATURE_FLAGS.editWorkspace);

  // Stripe checkout returns to the billing tab with ?project=<id>; make sure
  // the workspace being billed is the active one even if the browser had
  // another project selected.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("project");
    if (!requested || projects.length === 0) return;
    if (requested !== activeProjectId && projects.some((p) => p.id === requested)) {
      setActiveProjectId(requested);
    }
  }, [projects, activeProjectId, setActiveProjectId]);

  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [brandColor, setBrandColor] = useState(DEFAULT_BRAND_COLOR);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [fetchingBrand, setFetchingBrand] = useState(false);
  const [savingBranding, setSavingBranding] = useState(false);
  const [logoOverride, setLogoOverride] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const logoUrl = logoOverride === undefined ? ws?.logoUrl ?? null : logoOverride;

  useEffect(() => {
    if (!ws) return;
    setName(ws.name);
    setTagline(ws.tagline ?? "");
    setDescription(ws.description ?? "");
    setBrandColor(ws.brandColor ?? DEFAULT_BRAND_COLOR);
    setLogoOverride(undefined);
    setError(null);
    // Re-sync when the server values change (e.g. the workspaces query resolves
    // after onboarding), not only when the workspace id changes, otherwise a
    // stale cache leaves the brand fields empty.
  }, [ws?.id, ws?.name, ws?.tagline, ws?.description, ws?.brandColor]);

  // Rewards keeps its dedicated editor, reached through the Configure nav.
  if (tab === "rewards") return <RewardsPage />;
  const canEdit =
    canEditWorkspace && ["owner", "admin", "editor"].includes(ws?.role ?? "");
  const isOwner = ws?.role === "owner";
  const planAllowsHideBranding = Boolean(planInfo?.limits.hideBranding);

  const nameDirty = !!ws && name.trim() !== ws.name;
  const taglineDirty = !!ws && tagline.trim() !== (ws.tagline ?? "");
  const descriptionDirty = !!ws && description.trim() !== (ws.description ?? "");
  const brandColorDirty = !!ws && brandColor !== (ws.brandColor ?? DEFAULT_BRAND_COLOR);
  const dirty = nameDirty || taglineDirty || descriptionDirty || brandColorDirty;

  const resetDraft = () => {
    if (!ws) return;
    setName(ws.name);
    setTagline(ws.tagline ?? "");
    setDescription(ws.description ?? "");
    setBrandColor(ws.brandColor ?? DEFAULT_BRAND_COLOR);
    setError(null);
  };

  const handleSave = async () => {
    if (!ws || !canEdit || !dirty) return;
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {};
      if (nameDirty) payload.name = name.trim();
      if (taglineDirty) payload.tagline = tagline.trim() || null;
      if (descriptionDirty) payload.description = description.trim() || null;
      if (brandColorDirty) payload.brandColor = brandColor;
      const res = await fetch(`/api/projects/${ws.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to save workspace");
      await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({ title: "Workspace updated", variant: "success" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save workspace");
    } finally {
      setSaving(false);
    }
  };

  /** Re-reads the workspace's website and applies any changed tagline/description. */
  const handleFetchBrand = async () => {
    if (!ws || !canEdit || fetchingBrand) return;
    setFetchingBrand(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${ws.id}/refresh-brand`, {
        method: "POST",
        credentials: "include",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to fetch changes");
      if (json.updated) {
        if (typeof json.tagline !== "undefined") setTagline(json.tagline ?? "");
        if (typeof json.description !== "undefined") setDescription(json.description ?? "");
        if (typeof json.brandColor === "string") setBrandColor(json.brandColor || DEFAULT_BRAND_COLOR);
        await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
        const names = (json.changes as string[]).join(" and ");
        toast({ title: `Updated ${names} from your website`, variant: "success" });
      } else {
        toast({ title: "Nothing to update", description: "Your brand details already match your website." });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch changes");
    } finally {
      setFetchingBrand(false);
    }
  };

  /** Toggles the Rocko attribution across every public surface. */
  const handleHideBranding = async (next: boolean) => {
    if (!ws || !canEdit || savingBranding) return;
    setSavingBranding(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${ws.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ hideBranding: next }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to update branding");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/projects"] }),
        // Public boards and widget previews cache their payloads; branding
        // changes must reach them immediately.
        queryClient.invalidateQueries({ queryKey: ["community"] }),
        queryClient.invalidateQueries({ queryKey: ["widget"] }),
      ]);
      toast({
        title: next ? "Rocko branding hidden" : "Rocko branding restored",
        variant: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update branding");
    } finally {
      setSavingBranding(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !ws) return;
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("logo", file);
      const res = await fetch(`/api/projects/${ws.id}/logo`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to upload logo");
      setLogoOverride(json.logoUrl ?? null);
      queryClient.setQueriesData<Project[]>({ queryKey: ["/api/projects"] }, (prev) =>
        (prev ?? []).map((w) => (w.id === ws.id ? { ...w, logoUrl: json.logoUrl ?? null } : w)),
      );
      await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({ title: "Logo updated", variant: "success" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload logo");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  if (projectLoading || (userLoading && !user)) {
    return (
      <PageShell title={TAB_TITLES[tab]} description={TAB_DESCRIPTIONS[tab]} hideBack={tab === "billing" || tab === "access"}>
        <SettingsPanelSkeleton />
      </PageShell>
    );
  }

  if (!ws) {
    return (
      <PageShell title={TAB_TITLES[tab]} description={TAB_DESCRIPTIONS[tab]} hideBack={tab === "billing" || tab === "access"}>
        <div className="flex h-40 items-center justify-center">
          <p className="text-[13px] text-fg-muted">Select a workspace to view its details</p>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell title={TAB_TITLES[tab]} description={TAB_DESCRIPTIONS[tab]} hideBack={tab === "billing" || tab === "access"}>
      <div className="space-y-8 pb-8">
        {error && <p className="text-[13px] text-destructive">{error}</p>}

        {tab === "brand" && (
          <>
            {!canEdit && (
              <p className="text-[13px] text-fg-muted">
                You have view-only access to this workspace. Ask an owner or admin to make changes.
              </p>
            )}

            <section>
              <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
                Logo
              </h2>
              <div className="mt-1.5 flex flex-col gap-4 border-y border-[hsl(var(--card-divider))] py-4 sm:flex-row sm:items-center">
                <div className="flex min-w-0 items-center gap-4">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    onChange={handleLogoUpload}
                    className="hidden"
                    id="project-logo-upload"
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading || !canEdit}
                    aria-label="Change workspace logo"
                    className="group relative h-9 w-9 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border-none bg-transparent p-0 disabled:cursor-not-allowed"
                  >
                    {logoUrl ? (
                      <img
                        src={logoUrl}
                        alt={ws.name}
                        className="h-9 w-9 rounded-[8px] object-cover"
                      />
                    ) : (
                      <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-foreground text-[13px] font-bold text-background">
                        {projectInitials(ws.name)}
                      </span>
                    )}
                    {canEdit && (
                      <span
                        className={cn(
                          "absolute inset-0 flex items-center justify-center rounded-[8px] bg-black/45 transition-opacity",
                          uploading ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                        )}
                      >
                        {uploading ? (
                          <Loader className="h-4 w-4 animate-spin text-white" />
                        ) : (
                          <HugeiconsIcon
                            icon={Edit01Icon}
                            size={16}
                            strokeWidth={1.75}
                            className="text-white"
                          />
                        )}
                      </span>
                    )}
                  </button>
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-foreground">Workspace logo</p>
                    <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">
                      Shown in the sidebar and on public pages.
                      {canEdit ? " Click the logo to change it." : ""}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            <section>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
                    Brand Details
                  </h2>
                  <p className="mt-1 text-[12px] text-fg-muted">
                    The name, copy and colour used across your workspace.
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => void handleFetchBrand()}
                    disabled={fetchingBrand}
                    className="inline-flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 text-[12px] font-medium text-fg-muted transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-50"
                  >
                    {fetchingBrand ? "Fetching…" : "Fetch changes"}
                    <ArrowRight size={12} />
                  </button>
                )}
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1.5">
                  <span className="text-[12px] font-medium text-foreground">Name</span>
                  <TextInput
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSave();
                    }}
                    placeholder="Workspace name"
                    size="sm"
                    disabled={!canEdit}
                  />
                  <span className="text-[11px] leading-snug text-fg-muted">
                    Displayed across the app.
                  </span>
                </label>

                <label className="grid gap-1.5">
                  <span className="text-[12px] font-medium text-foreground">Tagline</span>
                  <TextInput
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSave();
                    }}
                    placeholder="Launch early access in minutes"
                    size="sm"
                    disabled={!canEdit}
                  />
                  <span className="text-[11px] leading-snug text-fg-muted">
                    A short line shown next to the workspace name.
                  </span>
                </label>

                <label className="grid gap-1.5 sm:col-span-2">
                  <span className="text-[12px] font-medium text-foreground">Description</span>
                  <TextInput
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe your workspace"
                    size="sm"
                    disabled={!canEdit}
                  />
                  <span className="text-[11px] leading-snug text-fg-muted">
                    A couple of sentences about what the workspace is for.
                  </span>
                </label>

              </div>

              <div className="mt-4 flex items-center justify-between gap-4 border-t border-[hsl(var(--card-divider))] pt-3.5">
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-foreground">Brand colour</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                    Used by your public surfaces.
                  </p>
                </div>
                <div className="shrink-0">
                  {canEdit ? (
                    <ColorPicker value={brandColor} onChange={setBrandColor} />
                  ) : (
                    <span className="inline-flex items-center gap-2 font-mono text-[12px] text-foreground">
                      {brandColor}
                    </span>
                  )}
                </div>
              </div>

              {canEdit && (
                <SettingsSaveBar
                  onSave={handleSave}
                  onCancel={resetDraft}
                  isSaving={saving}
                  hasChanges={dirty}
                  saveLabel="Save"
                  className="mt-4"
                />
              )}

              <div className="mt-5 border-t border-[hsl(var(--card-divider))] pt-2">
                <SettingsSwitchRow
                  label="Hide Rocko branding"
                  description={
                    planAllowsHideBranding
                      ? "Removes the Rocko badge from your waitlist and community."
                      : `Available on Business. You're on the ${planInfo?.limits.label ?? "Free"} plan.`
                  }
                  checked={Boolean(ws.hideBranding) && planAllowsHideBranding}
                  onCheckedChange={(next) => void handleHideBranding(next)}
                  disabled={!canEdit || !planAllowsHideBranding || savingBranding}
                />
              </div>
            </section>
          </>
        )}

        {tab === "domain" && (
          <ProjectDomainsManager projectId={ws.id} />
        )}

        {tab === "access" && (
          <CommunityAccessSection
            projectId={ws.id}
            canEdit={canEdit}
            isLive={ws.stage === "live"}
          />
        )}

        {tab === "tags" && (
          <BoardStacksSection projectId={ws?.id} canEdit={canEdit} />
        )}

        {tab === "changelog" && (
          <ChangelogSettingsSection projectId={ws?.id} canEdit={canEdit} />
        )}

        {tab === "developer" && (
          <section>
            <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">Dev</h2>
            <div className="mt-1.5 divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
              <SettingsRow label="REST API" description="Workspace-scoped keys for members, waitlists, feedback and Changelog entries.">
                <TextLink href="/account/api" className="text-[13px]">
                  Manage API keys
                </TextLink>
              </SettingsRow>
              <SettingsRow label="MCP" description="Connect an AI client to this workspace with a scoped key.">
                <TextLink href="/account/mcp" className="text-[13px]">
                  Manage MCP keys
                </TextLink>
              </SettingsRow>
              <SettingsRow label="Docs" description="REST API and connector references.">
                <TextLink href="/docs/api" className="text-[13px]">
                  Read the docs
                </TextLink>
              </SettingsRow>
            </div>
          </section>
        )}

        {tab === "team" && (
          <section>
            <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">Team</h2>
            <div className="mt-1.5 divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
              <SettingsRow label="Roles and permissions" description="Control who can join and post; team seats follow your plan.">
                <TextLink href="/workspaces/configure/access" className="text-[13px]">
                  Manage access
                </TextLink>
              </SettingsRow>
              <SettingsRow label="Seats" description="See the seats included in your current plan.">
                <TextLink href="/workspaces/configure/billing" className="text-[13px]">
                  Manage plan
                </TextLink>
              </SettingsRow>
            </div>
          </section>
        )}

        {tab === "billing" && ws && (
          <ProjectBillingSection projectId={ws.id} canManage={isOwner} />
        )}

        {tab === "usage" && ws && <ProjectUsageSection projectId={ws.id} />}

        {tab === "share" && (
          <>
            <ShareOnRockoSection projectId={ws.id} canEdit={canEdit} />
            <SocialShareSection projectId={ws.id} />
          </>
        )}

        {tab === "danger" && (isOwner ? (
          <div className="py-4">
            <SettingsSection cardless title="Delete Workspace">
              <DeleteProjectRow project={ws} userEmail={user?.email ?? ""} />
            </SettingsSection>
          </div>
        ) : (
          <p className="py-4 text-[13px] text-fg-muted">
            Only workspace owners can manage the danger zone.
          </p>
        ))}
      </div>
    </PageShell>
  );
}
