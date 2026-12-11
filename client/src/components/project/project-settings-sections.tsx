import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SettingsDisplayRow,
  SettingsRow,
  SettingsSaveBar,
  SettingsSwitchRow,
} from "@/components/settings-ui";
import { Button } from "@/components/button";
import { TextButton } from "@/components/text-button";
import { ListSkeleton, ModalCard } from "@/components/ds";
import { Textarea, TextInput } from "@/components/text-input";
import { TinyToggle } from "@/components/ui/tiny-toggle";
import { OptionDropdown } from "@/components/waitlist/editor/OptionDropdown";
import { LaunchImagePicker } from "@/components/stack/LaunchImagePicker";
import { useProject } from "@/contexts/project-context";
import { stackPath } from "@/lib/stack-url";
import {
  stackSiteOrigin,
  publicCommunityPath,
  publicWaitlistPath,
  workspaceSiteCommunityUrl,
  workspaceSiteOrigin,
  workspaceSiteWaitlistUrl,
} from "@shared/public-urls";
import {
  FEATURED_DESCRIPTION_MAX,
  FEATURED_TITLE_MAX,
  FEATURED_USERS_NEEDED_MAX,
  isUnlimitedGoal,
  type FeaturedSettings,
} from "@shared/featured";
import { usePlan } from "@/hooks/use-user";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { ShareTargetRows } from "@/components/share-target-rows";
import { fetchMyCommunity, saveMyCommunity, type CommunityDto } from "@/lib/community-api";
import {
  fetchFeaturedSettings,
  removeFeaturedLaunch,
  saveFeaturedEnabled,
  saveFeaturedLaunch,
} from "@/lib/featured-api";

/* ──────────────────────────────────────────────────────────────────────────
   Data hooks
   ────────────────────────────────────────────────────────────────────────── */

export type WaitlistSummary = { id: string; name: string; slug: string; status: string };

export function useProjectWaitlists(projectId: string) {
  return useQuery<WaitlistSummary[]>({
    queryKey: [`/api/waitlists?projectId=${projectId}`],
    queryFn: async () => {
      const res = await fetch(`/api/waitlists?projectId=${projectId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load waitlists");
      return res.json();
    },
    enabled: !!projectId,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

export function useMyCommunity(projectId: string) {
  return useQuery<CommunityDto | null>({
    queryKey: ["/api/communities/mine", projectId],
    queryFn: () => fetchMyCommunity(projectId),
    enabled: !!projectId,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

function CommunityEmpty({ isLoading }: { isLoading: boolean }) {
  if (isLoading) return <ListSkeleton rows={2} />;
  return (
    <div className="flex items-start gap-3 rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] px-[12px] py-[12px]">
      <p className="text-[12px] leading-relaxed text-fg-warm">
        Set up your board first, then its branding and access settings live here.{" "}
        <Link href="/boards/edit" className="text-foreground underline-offset-2 hover:underline">
          Open the board editor
        </Link>
        .
      </p>
    </div>
  );
}

function useErrorToast() {
  const { toast } = useToast();
  return (title: string, err: unknown) =>
    toast({
      title,
      description: err instanceof Error ? err.message : undefined,
      variant: "destructive",
    });
}

/* ──────────────────────────────────────────────────────────────────────────
   Community access (moved from the community editor's Configure tab)
   ────────────────────────────────────────────────────────────────────────── */

export function CommunityAccessSection({
  projectId,
  canEdit,
  isLive,
}: {
  projectId: string;
  canEdit: boolean;
  isLive: boolean;
}) {
  const { data: community, isLoading } = useMyCommunity(projectId);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const toastError = useErrorToast();

  const [visibility, setVisibility] = useState<"public" | "private">("private");
  const [approval, setApproval] = useState<"manual" | "on_join" | "on_launch">("on_join");
  const [allowWaitlistJoin, setAllowWaitlistJoin] = useState(false);
  const [membersCanPost, setMembersCanPost] = useState(false);
  const [anonymousPosting, setAnonymousPosting] = useState(false);
  const [guestPosting, setGuestPosting] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!community || loadedIdRef.current === community.id) return;
    loadedIdRef.current = community.id;
    setVisibility(community.config.visibility);
    setApproval(community.config.approval);
    setAllowWaitlistJoin(community.config.allowWaitlistJoin);
    setMembersCanPost(community.config.membersCanPost);
    setAnonymousPosting(community.config.anonymousPosting);
    setGuestPosting(community.config.guestPosting);
  }, [community]);

  if (!community) return <CommunityEmpty isLoading={isLoading} />;

  const launched = Boolean(community.launchedAt);
  const joinRule =
    approval === "manual"
      ? "They wait in Members → Applications until you approve them."
      : approval === "on_launch"
        ? "They stay pending and join when you launch the community."
        : "They get access and their welcome email as soon as they confirm.";

  const dirty =
    visibility !== community.config.visibility ||
    approval !== community.config.approval ||
    allowWaitlistJoin !== community.config.allowWaitlistJoin ||
    membersCanPost !== community.config.membersCanPost ||
    anonymousPosting !== community.config.anonymousPosting ||
    guestPosting !== community.config.guestPosting;

  const resetDraft = () => {
    setVisibility(community.config.visibility);
    setApproval(community.config.approval);
    setAllowWaitlistJoin(community.config.allowWaitlistJoin);
    setMembersCanPost(community.config.membersCanPost);
    setAnonymousPosting(community.config.anonymousPosting);
    setGuestPosting(community.config.guestPosting);
  };

  const handleSave = async () => {
    if (!canEdit || !dirty || saving) return;
    setSaving(true);
    try {
      await saveMyCommunity({
        projectId,
        name: community.name,
        slug: community.slug,
        config: {
          ...community.config,
          visibility,
          approval,
          allowWaitlistJoin,
          membersCanPost,
          anonymousPosting,
          guestPosting,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/communities/mine", projectId] });
      toast({ title: "Access settings saved", variant: "success" });
    } catch (err) {
      toastError("Could not save access", err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
        {isLive && (
          <SettingsRow
            label="Visibility"
            description={
              visibility === "private"
                ? "Only approved members and your team can open the community."
                : "Anyone with the link can open the community."
            }
          >
            <OptionDropdown
              className="w-[150px]"
              aria-label="Visibility"
              value={visibility}
              options={[
                { value: "public", label: "Public" },
                { value: "private", label: "Private" },
              ]}
              disabled={!canEdit}
              onChange={(value) => setVisibility(value as "public" | "private")}
            />
          </SettingsRow>
        )}
        <SettingsRow label="New members" description={joinRule}>
          <OptionDropdown
            className="w-[190px]"
            aria-label="When waitlist members join"
            value={approval}
            options={[
              { value: "on_join", label: "Join automatically" },
              { value: "manual", label: "Review each request" },
              // Legacy mode, only shown when an existing community still has it
              // selected. New communities get the simpler two-option model.
              ...(approval === "on_launch"
                ? ([{ value: "on_launch", label: "Join at launch" }] as const)
                : []),
            ]}
            disabled={!canEdit}
            onChange={(value) => setApproval(value as "manual" | "on_join" | "on_launch")}
          />
        </SettingsRow>
        {isLive && (
          <>
            <SettingsSwitchRow
              label="Members can post"
              description={
                launched
                  ? "Let members start discussions in the stream."
                  : "Member posting turns on when you launch the community."
              }
              checked={membersCanPost}
              onCheckedChange={setMembersCanPost}
              disabled={!canEdit || !launched}
            />
            <SettingsSwitchRow
              label="Anonymous posting"
              description="Let members post without showing their name."
              checked={anonymousPosting}
              onCheckedChange={setAnonymousPosting}
              disabled={!canEdit}
            />
            <SettingsSwitchRow
              label="Guest posting"
              description={
                isLive
                  ? "Let signed-out visitors post without an account."
                  : "Available once your workspace goes live."
              }
              checked={guestPosting}
              onCheckedChange={setGuestPosting}
              disabled={!canEdit || !isLive}
            />
          </>
        )}
        {canEdit && (
          <SettingsSaveBar
            onSave={() => void handleSave()}
            onCancel={resetDraft}
            isSaving={saving}
            hasChanges={dirty}
            className="mt-0 py-[12px]"
          />
        )}
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   Social share, opens each network with a prefilled post and the link
   ────────────────────────────────────────────────────────────────────────── */

export function SocialShareSection({ projectId }: { projectId: string }) {
  const { activeProject } = useProject();
  const { toast } = useToast();
  const { data: waitlists = [], isLoading: waitlistsLoading } = useProjectWaitlists(projectId);
  const { data: community, isLoading: communityLoading } = useMyCommunity(projectId);

  if (waitlistsLoading || communityLoading) return <ListSkeleton rows={2} />;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://askrocko.com";
  const publishedCommunity = community?.status === "published" ? community : null;
  // Never share a draft: its public URL returns 404 until it is published.
  const publishedWaitlist =
    waitlists.find((waitlist) => waitlist.status === "published") ?? null;
  const sharePath = publishedCommunity
    ? publicCommunityPath(publishedCommunity.slug)
    : publishedWaitlist
      ? publicWaitlistPath(publishedWaitlist.slug)
      : null;
  const shareUrl = activeProject?.slug
    ? publishedCommunity
      ? workspaceSiteCommunityUrl(activeProject.slug, publishedCommunity.slug)
      : publishedWaitlist
        ? workspaceSiteWaitlistUrl(activeProject.slug, publishedWaitlist.slug)
        : workspaceSiteOrigin(activeProject.slug)
    : sharePath
      ? `${origin}${sharePath}`
      : origin;
  const projectName = activeProject?.name ?? "our product";
  const shareText = `We're building ${projectName}. Join the list and get early access:`;

  return (
    <section className="w-full">
      <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
        Post About It
      </h2>
      <div className="mt-1.5 border-y border-[hsl(var(--card-divider))]">
        <ShareTargetRows
          shareText={shareText}
          shareUrl={shareUrl}
          enabled={Boolean(sharePath)}
        />
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   Share on Rocko
   ────────────────────────────────────────────────────────────────────────── */

type LaunchForm = {
  title: string;
  description: string;
  usersNeeded: string;
  unlimited: boolean;
  imageUrls: string[];
};

function launchFormFor(waitlist: FeaturedSettings["waitlists"][number]): LaunchForm {
  const maxSignups = waitlist.launch
    ? waitlist.launch.usersNeeded
    : (waitlist.maxSignups ?? 0);
  return {
    title: waitlist.launch?.title ?? waitlist.name,
    description: waitlist.launch?.description ?? "",
    usersNeeded: maxSignups > 0 ? String(maxSignups) : "100",
    unlimited: maxSignups <= 0,
    imageUrls: waitlist.launch?.imageUrls ?? [],
  };
}

export function ShareOnRockoSection({
  projectId,
  canEdit,
}: {
  projectId: string;
  canEdit: boolean;
}) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: planInfo } = usePlan(projectId);
  const {
    data,
    isLoading,
    error,
  } = useQuery<FeaturedSettings>({
    queryKey: ["/api/featured/mine", projectId],
    queryFn: () => fetchFeaturedSettings(projectId),
    enabled: !!projectId,
  });

  const [enabled, setEnabled] = useState(false);
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [editing, setEditing] = useState<FeaturedSettings["waitlists"][number] | null>(null);
  const [form, setForm] = useState<LaunchForm>({
    title: "",
    description: "",
    usersNeeded: "100",
    unlimited: false,
    imageUrls: [],
  });
  const [savingLaunch, setSavingLaunch] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    if (data) setEnabled(data.enabled);
  }, [data]);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/featured/mine", projectId] });

  const changeEnabled = async (next: boolean) => {
    if (!canEdit || savingEnabled) return;
    const previous = enabled;
    setEnabled(next);
    setSavingEnabled(true);
    try {
      await saveFeaturedEnabled(projectId, next);
      await refresh();
      toast({
        title: next ? "WaitBase is on" : "WaitBase is off",
        description: next
          ? "Selected launches can now appear on WaitBase."
          : "Your launches stay saved but are hidden from WaitBase.",
        variant: "success",
      });
    } catch (err) {
      setEnabled(previous);
      toast({
        title: "Could not update WaitBase",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSavingEnabled(false);
    }
  };

  const openLaunch = (waitlist: FeaturedSettings["waitlists"][number]) => {
    setEditing(waitlist);
    setForm(launchFormFor(waitlist));
  };

  const removeLaunch = async (waitlist: FeaturedSettings["waitlists"][number]) => {
    if (!canEdit || removingId) return;
    if (
      !window.confirm(
        `Remove ${waitlist.launch?.title ?? waitlist.name} from WaitBase?`,
      )
    ) {
      return;
    }
    setRemovingId(waitlist.id);
    try {
      await removeFeaturedLaunch(projectId, waitlist.id);
      await refresh();
      toast({ title: "Removed from WaitBase", variant: "success" });
    } catch (err) {
      toast({
        title: "Could not remove launch",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setRemovingId(null);
    }
  };

  const saveLaunch = async () => {
    if (!editing || savingLaunch) return;
    const title = form.title.trim();
    const usersNeeded = Number.parseInt(form.usersNeeded, 10);
    if (!title) {
      toast({ title: "Add a launch title", variant: "destructive" });
      return;
    }
    if (
      !form.unlimited &&
      (!Number.isFinite(usersNeeded) ||
        usersNeeded < 1 ||
        usersNeeded > FEATURED_USERS_NEEDED_MAX)
    ) {
      toast({
        title: `Enter between 1 and ${FEATURED_USERS_NEEDED_MAX.toLocaleString()} signups`,
        variant: "destructive",
      });
      return;
    }
    setSavingLaunch(true);
    try {
      await saveFeaturedLaunch(projectId, editing.id, {
        title,
        description: form.description.trim(),
        usersNeeded: form.unlimited ? 0 : usersNeeded,
        imageUrls: form.imageUrls,
      });
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["featured-launches"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/featured/choices"] }),
      ]);
      setEditing(null);
      toast({ title: "Launch saved", variant: "success" });
    } catch (err) {
      toast({
        title: "Could not save launch",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSavingLaunch(false);
    }
  };

  if (isLoading) return <ListSkeleton rows={2} />;
  if (error || !data) {
    return (
      <section>
        <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
          WaitBase
        </h2>
        <div className="mt-1.5 border-y border-[hsl(var(--card-divider))] py-1">
          <SettingsDisplayRow
            label="Could not load WaitBase settings"
            description={error instanceof Error ? error.message : "Try refreshing the page."}
          />
        </div>
      </section>
    );
  }

  const shareLimit = data.limit;
  const selected = data.waitlists.filter((waitlist) => Boolean(waitlist.launch));
  const atLimit = shareLimit !== "unlimited" && selected.length >= shareLimit;
  const limitLabel = shareLimit === "unlimited" ? "unlimited waitlists" : `${shareLimit} waitlist${shareLimit === 1 ? "" : "s"}`;
  const planLabel = planInfo?.limits.label ?? "Free";

  return (
    <>
      <section className="w-full">
        <div className="flex items-end justify-between gap-3">
          <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
            WaitBase
          </h2>
          <div className="flex shrink-0 items-center">
            <TextButton
              type="button"
              onClick={() =>
                window.open(
                  stackSiteOrigin(),
                  "_blank",
                  "noopener,noreferrer",
                )
              }
            >
              Visit Site
            </TextButton>
          </div>
        </div>
        <div className="mt-1.5 divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
        <SettingsSwitchRow
          label="Show my waitlists on Rocko"
          description="List selected launches on WaitBase so new people can discover and join them."
          checked={enabled}
          onCheckedChange={(next) => void changeEnabled(next)}
          disabled={!canEdit || savingEnabled}
        />
        <SettingsDisplayRow
          label="WaitBase page"
          description="See how your launch cards appear to visitors."
        >
          <TextButton onClick={() => navigate(stackPath("/home"))}>
            Preview
          </TextButton>
        </SettingsDisplayRow>
        {enabled ? (
          data.waitlists.length === 0 ? (
            <SettingsDisplayRow
              label="No waitlist yet"
              description="Create a published waitlist before adding it to WaitBase."
            />
          ) : (
            <>
              {data.waitlists.map((waitlist) => {
                const checked = Boolean(waitlist.launch);
                const unpublished = waitlist.status !== "published";
                const disabled =
                  !canEdit ||
                  unpublished ||
                  removingId === waitlist.id ||
                  (!checked && atLimit);
                return (
                  <SettingsRow
                    key={waitlist.id}
                    label={waitlist.launch?.title ?? waitlist.name}
                    description={
                      unpublished
                        ? "Publish this waitlist before adding it to WaitBase."
                        : waitlist.launch
                          ? `${
                              isUnlimitedGoal(waitlist.launch.usersNeeded)
                                ? "No limit"
                                : `${waitlist.launch.usersNeeded.toLocaleString()} signup cap`
                            } · ${publicWaitlistPath(waitlist.slug)}`
                          : `Not on WaitBase · ${publicWaitlistPath(waitlist.slug)}`
                    }
                  >
                    <div className="flex items-center gap-2">
                      {checked && (
                        <Button
                          design="pill-ghost"
                          size="xs"
                          disabled={!canEdit || removingId === waitlist.id}
                          onClick={() => openLaunch(waitlist)}
                        >
                          Edit
                        </Button>
                      )}
                      <TinyToggle
                        checked={checked}
                        onCheckedChange={(next) => {
                          if (next) openLaunch(waitlist);
                          else void removeLaunch(waitlist);
                        }}
                        disabled={disabled}
                        title={
                          disabled
                            ? unpublished
                              ? "Publish this waitlist first"
                              : `Your ${planLabel} plan can list ${limitLabel}`
                            : undefined
                        }
                      />
                    </div>
                  </SettingsRow>
                );
              })}
            </>
          )
        ) : (
          <SettingsDisplayRow
            label="Off"
            description="Turn this on to choose waitlists and create their launch cards."
          />
        )}
        </div>
      </section>

      <ModalCard
        open={Boolean(editing)}
        onClose={() => {
          if (!savingLaunch) setEditing(null);
        }}
        size="md"
        title={editing?.launch ? "Edit WaitBase launch" : "Create a WaitBase launch"}
        description="This is the card people see on WaitBase."
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={savingLaunch}
              onClick={() => setEditing(null)}
            >
              Cancel
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              isLoading={savingLaunch}
              onClick={() => void saveLaunch()}
            >
              {editing?.launch ? "Save launch" : "Create launch"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block">
            <span className="text-[12.5px] font-medium text-fg-strong">Launch title</span>
            <TextInput
              className="mt-1.5 w-full"
              maxLength={FEATURED_TITLE_MAX}
              value={form.title}
              placeholder={editing?.name ?? "Your launch"}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, title: event.target.value }))
              }
            />
          </label>
          <label className="block">
            <span className="text-[12.5px] font-medium text-fg-strong">Description</span>
            <Textarea
              className="mt-1.5 w-full"
              rows={4}
              maxLength={FEATURED_DESCRIPTION_MAX}
              value={form.description}
              placeholder="What are you building, and why should people join early?"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, description: event.target.value }))
              }
            />
            <span className="mt-1 block text-right text-[11px] text-fg-faint">
              {form.description.length}/{FEATURED_DESCRIPTION_MAX}
            </span>
          </label>
          <div>
            <span className="text-[12.5px] font-medium text-fg-strong">Images</span>
            <div className="mt-1.5">
              <LaunchImagePicker
                value={form.imageUrls}
                onChange={(imageUrls) => setForm((prev) => ({ ...prev, imageUrls }))}
                disabled={savingLaunch}
              />
            </div>
          </div>
          <div className="rounded-[12px] border border-border bg-surface-subtle/40 px-3.5 py-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[12.5px] font-medium text-fg-strong">Maximum signups</p>
                <p className="mt-0.5 text-[11px] font-[450] text-fg-faint">
                  The waitlist pauses automatically at this number. Turn on Unlimited for no cap.
                </p>
              </div>
              <label className="flex shrink-0 items-center gap-2">
                <span className="text-[11.5px] font-medium text-fg-muted">Unlimited</span>
                <TinyToggle
                  checked={form.unlimited}
                  onCheckedChange={(unlimited) => setForm((prev) => ({ ...prev, unlimited }))}
                  disabled={savingLaunch}
                />
              </label>
            </div>
            <TextInput
              className="mt-2.5 w-full"
              type="number"
              min={1}
              max={FEATURED_USERS_NEEDED_MAX}
              disabled={form.unlimited || savingLaunch}
              value={form.unlimited ? "" : form.usersNeeded}
              placeholder={form.unlimited ? "∞" : "100"}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, usersNeeded: event.target.value }))
              }
            />
          </div>
        </div>
      </ModalCard>
    </>
  );
}
