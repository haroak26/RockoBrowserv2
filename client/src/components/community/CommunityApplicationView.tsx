import { useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Clock, Loader2, Pencil, X } from "lucide-react";
import type { CommunityConfig } from "@shared/community";
import type { CommunityPostDto } from "@/lib/community-api";
import { workspaceSiteWaitlistUrl } from "@shared/public-urls";
import type { CommunityMemberSession } from "@shared/member";
import { useToast } from "@/hooks/use-toast";
import {
  useCommunityLeave,
  useCommunitySignOut,
} from "@/hooks/use-community-member";
import { cn } from "@/lib/utils";
import { Button } from "@/components/button";
import { ModalCard } from "@/components/ds";
import { TextInput } from "@/components/text-input";
import { CommunityUpdatesStream } from "@/components/community/CommunityPage";
import { ReferralField } from "@/components/community/account-ui";
import { TextButton } from "@/components/text-button";
import {
  SettingsDisplayRow,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-ui";

type MemberSession = Extract<CommunityMemberSession, { kind: "member" }>;

function formatDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "M"
  );
}

function referralLinkFor(session: MemberSession): string | null {
  const membership = session.membership;
  if (!membership?.referralCode) return null;
  const base = workspaceSiteWaitlistUrl(
    session.community.workspaceSlug,
    membership.waitlistSlug,
  );
  return `${base}?ref=${encodeURIComponent(membership.referralCode)}`;
}

type StepState = "done" | "current" | "upcoming" | "failed";

const STATUS_TONE = {
  success: "bg-success/10 text-success",
  warning: "bg-warning/12 text-warning",
  danger: "bg-danger/10 text-danger",
  muted: "bg-[hsl(var(--surface-hover))] text-fg-muted",
} as const;

function ApplicationStep({
  label,
  description,
  state,
  accent,
  last,
}: {
  label: string;
  description: string;
  state: StepState;
  accent: string;
  last?: boolean;
}) {
  const icon =
    state === "done" ? Check : state === "failed" ? X : state === "current" ? Clock : null;

  return (
    <li className="relative flex gap-3 pb-6 last:pb-0">
      {!last ? (
        <span
          aria-hidden
          className="absolute left-[11px] top-[26px] h-[calc(100%-26px)] w-px bg-[hsl(var(--border))]"
        />
      ) : null}
      <span
        className={cn(
          "relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px]",
          state === "done" && "border-transparent text-white",
          state === "current" && "border-transparent text-white",
          state === "failed" && "border-transparent bg-danger text-white",
          state === "upcoming" && "border-[hsl(var(--border))] bg-background text-fg-faint",
        )}
        style={
          state === "done" || state === "current" ? { backgroundColor: accent } : undefined
        }
      >
        {icon ? <IconGlyph icon={icon} /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      </span>
      <div className="min-w-0 pt-1">
        <p className="text-[13px] font-medium leading-tight text-foreground">{label}</p>
        <p className="mt-1 text-[12px] leading-snug text-fg-muted">{description}</p>
      </div>
    </li>
  );
}

function IconGlyph({ icon: Icon }: { icon: typeof Check }) {
  return <Icon size={12} strokeWidth={2.6} aria-hidden />;
}

function ApplicationTabNav({
  active,
  onChange,
}: {
  active: "home" | "account";
  onChange: (view: "home" | "account") => void;
}) {
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });
  const [ready, setReady] = useState(false);
  const tabs = [
    { id: "home" as const, label: "Home" },
    { id: "account" as const, label: "Account" },
  ];

  useLayoutEffect(() => {
    const update = () => {
      const element = itemRefs.current[active];
      if (!element) return;
      setIndicator((prev) =>
        prev.left === element.offsetLeft && prev.width === element.offsetWidth
          ? prev
          : { left: element.offsetLeft, width: element.offsetWidth },
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [active]);

  useLayoutEffect(() => {
    if (ready) return;
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, [ready]);

  return (
    <nav className="relative ml-auto flex h-14 shrink-0 items-stretch gap-4 sm:gap-6">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          ref={(node) => {
            itemRefs.current[tab.id] = node;
          }}
          type="button"
          onClick={() => onChange(tab.id)}
          aria-current={active === tab.id ? "page" : undefined}
          className={cn(
            "shrink-0 text-[14px] font-medium transition-colors",
            active === tab.id
              ? "text-foreground"
              : "text-fg-muted hover:text-foreground",
          )}
        >
          {tab.label}
        </button>
      ))}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute -bottom-px h-[2px] rounded-full bg-foreground",
          ready && "transition-[left,width] duration-300 ease-out",
        )}
        style={{ left: indicator.left, width: indicator.width }}
      />
    </nav>
  );
}

export function CommunityApplicationView({
  session,
  slug,
  config,
  posts,
  initialView = "home",
  preview = false,
}: {
  session: MemberSession;
  slug: string;
  /** Present once the board payload is available for an approved member. */
  config?: CommunityConfig;
  /** Owner updates shown to approved members while the community is locked. */
  posts?: CommunityPostDto[];
  /** Tab shown when the URL has no `view` query param. */
  initialView?: "home" | "account";
  /** Render mock data without reading or writing the API. */
  preview?: boolean;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const leave = useCommunityLeave(slug);
  const signOut = useCommunitySignOut(slug, "member");

  const membership = session.membership;
  const stage = membership?.stage ?? "applied";
  const declined = stage === "declined";
  const left = stage === "left";
  const approved = Boolean(session.member) && !declined && !left;
  const name = session.community.name;
  const accent = session.community.accent || "#2E933C";
  const [displayName, setDisplayName] = useState(session.account.name ?? "");
  const [savingName, setSavingName] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState(session.account.avatarUrl);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const requestedView = searchParams.get("view");
  const view: "home" | "account" =
    requestedView === "account" || requestedView === "home"
      ? requestedView
      : initialView;
  const setView = (next: "home" | "account") => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set("view", next);
        return params;
      },
      { replace: true },
    );
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submitted = formatDate(membership?.confirmedAt);
  const accountName =
    session.account.name?.trim() || displayName.trim() || session.account.email.split("@")[0];
  const joined = formatDate(session.account.createdAt);
  const referralLink = referralLinkFor(session);
  const position = membership?.position ?? null;

  const status = declined
    ? {
        title: "Application not approved",
        body:
          membership?.communityRejectionReason ||
          `Your request to join ${name} was not approved.`,
        pill: "Not approved",
        tone: STATUS_TONE.danger,
      }
    : left
      ? {
          title: "You left this community",
          body: `You can rejoin from the waitlist while ${name} stays public.`,
          pill: "Left community",
          tone: STATUS_TONE.muted,
        }
      : approved
        ? {
            title: "You're in",
            body: `Your membership is active. The team will open ${name} soon and post updates here as they get ready.`,
            pill: "Approved",
            tone: STATUS_TONE.success,
          }
        : {
            title: "You're on the list",
            body: `${name} reviews applications before granting access. We'll email you when there's a decision.`,
            pill: "Under review",
            tone: STATUS_TONE.warning,
          };

  const previewNotice = (action: string) => {
    toast({
      title: "Preview only",
      description: `${action} is disabled while previewing the application UI.`,
    });
  };

  const saveDisplayName = async () => {
    const next = displayName.trim();
    if (savingName || next === (session.account.name ?? "")) return;
    if (preview) return;
    setSavingName(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name: next }),
      });
      if (!res.ok) throw new Error("Failed to update your account");
      const updated = await res.json();
      queryClient.setQueryData(["community-member", slug], updated);
      toast({ title: "Account updated", variant: "success" });
    } catch (err) {
      setDisplayName(session.account.name ?? "");
      toast({
        title: "Could not update your account",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSavingName(false);
    }
  };

  const uploadAvatar = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      toast({
        title: "Choose an image",
        description: "Use a PNG, JPG, GIF or WEBP picture.",
        variant: "destructive",
      });
      return;
    }
    if (preview) {
      setAvatarUrl(URL.createObjectURL(file));
      toast({ title: "Profile picture updated", variant: "success" });
      return;
    }
    setAvatarUploading(true);
    try {
      const formData = new FormData();
      formData.append("avatar", file);
      const res = await fetch(
        `/api/communities/${encodeURIComponent(slug)}/member/avatar`,
        { method: "POST", credentials: "include", body: formData },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(data?.message || "Failed to upload your profile picture");
      }
      const updated = await res.json();
      queryClient.setQueryData(["community-member", slug], updated);
      setAvatarUrl(updated.account?.avatarUrl ?? null);
      toast({ title: "Profile picture updated", variant: "success" });
    } catch (err) {
      toast({
        title: "Could not update your picture",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setAvatarUploading(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  };

  const withdraw = () => {
    if (preview) {
      previewNotice(approved ? "Leaving the community" : "Withdrawing");
      return;
    }
    const verb = approved ? "Leave" : "Withdraw from";
    if (
      !window.confirm(
        `${verb} ${name}? You can rejoin later while the community stays public.`,
      )
    ) {
      return;
    }
    leave.mutate(undefined, {
      onSuccess: () => {
        toast({ title: "You left the community", variant: "success" });
        window.location.reload();
      },
      onError: (err) =>
        toast({
          title: "Could not leave the community",
          description: err instanceof Error ? err.message : undefined,
          variant: "destructive",
        }),
    });
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteOpen(false);
    setDeleteConfirm("");
    setDeleteError(null);
  };

  const deleteAccount = async () => {
    if (deleting) return;
    if (preview) {
      closeDelete();
      previewNotice("Account deletion");
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(
        `/api/communities/${encodeURIComponent(slug)}/member/account`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ confirm: deleteConfirm }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(data?.message || "Failed to delete your account");
      }
      queryClient.setQueryData(["community-member", slug], null);
      toast({ title: "Account deleted", variant: "success" });
      window.location.reload();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete your account");
      setDeleting(false);
    }
  };

  const handleSignOut = () => {
    if (preview) {
      previewNotice("Signing out");
      return;
    }
    signOut.mutate(undefined, {
      onSuccess: () => window.location.reload(),
      onError: (err) =>
        toast({
          title: "Could not sign out",
          description: err instanceof Error ? err.message : undefined,
          variant: "destructive",
        }),
    });
  };

  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-30 border-b border-[hsl(var(--border))] bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-[920px] items-center gap-3 px-5 sm:px-6">
          <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-[9px] border border-[hsl(var(--border))] bg-[hsl(var(--surface-hover))]">
            {session.community.logoUrl ? (
              <img src={session.community.logoUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="text-[12px] font-semibold text-fg-soft">{initials(name)}</span>
            )}
          </span>
          <span className="min-w-0 truncate text-[14px] font-medium text-foreground">{name}</span>

          <ApplicationTabNav active={view} onChange={setView} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-[920px] px-4 py-7 sm:px-6 sm:py-10">
        {view === "account" ? (
          <div className="mx-auto w-full max-w-[720px]">
            <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="relative h-12 w-12 shrink-0 sm:h-14 sm:w-14">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadAvatar(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarUploading}
                  aria-label="Change profile picture"
                  className="group relative grid h-full w-full cursor-pointer place-items-center overflow-hidden rounded-full bg-[hsl(var(--surface-hover))] text-[16px] font-semibold text-fg-soft disabled:cursor-default sm:text-[18px]"
                >
                  {avatarUrl ? (
                    <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initials(accountName)
                  )}
                  <span
                    className={cn(
                      "absolute inset-0 flex items-center justify-center rounded-full bg-black/45 transition-opacity",
                      avatarUploading
                        ? "opacity-100"
                        : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
                    )}
                  >
                    {avatarUploading ? (
                      <Loader2 className="h-4 w-4 animate-spin text-white" />
                    ) : (
                      <Pencil className="h-4 w-4 text-white" />
                    )}
                  </span>
                </button>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="min-w-0 text-[20px] font-medium leading-tight tracking-[-0.02em] [overflow-wrap:anywhere] sm:text-[24px]">
                    {accountName}
                  </h1>
                  <span
                    className={cn(
                      "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold",
                      status.tone,
                    )}
                  >
                    {status.pill}
                  </span>
                </div>
                <p className="mt-1 text-[12.5px] leading-[1.5] text-fg-muted [overflow-wrap:anywhere]">
                  {session.account.email}
                  {joined && <span> · Joined {joined}</span>}
                </p>
              </div>
            </header>

            <div className="mt-8 space-y-8">
              <SettingsSection cardless title="Profile">
                <SettingsRow
                  label="Display name"
                  description="This is the name members see on your posts and profile."
                >
                  <TextInput
                    value={displayName}
                    disabled={savingName}
                    placeholder="Your display name"
                    onChange={(event) => setDisplayName(event.target.value)}
                    onBlur={() => void saveDisplayName()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                    size="sm"
                    className="min-w-0 w-full sm:w-64"
                  />
                </SettingsRow>
                <SettingsDisplayRow
                  label="Email"
                  description="Used to sign in and receive community emails."
                  value={session.account.email}
                />
                {joined && <SettingsDisplayRow label="Joined" value={joined} />}
              </SettingsSection>

              <SettingsSection cardless title="Membership">
                <SettingsRow label="Status" description={status.body}>
                  <span
                    className={cn(
                      "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold",
                      status.tone,
                    )}
                  >
                    {status.pill}
                  </span>
                </SettingsRow>
                {membership && (
                  <>
                    <SettingsDisplayRow label="Waitlist" value={membership.waitlistName} />
                    <SettingsDisplayRow
                      label="Position"
                      value={position ? `#${position.toLocaleString()}` : "—"}
                    />
                    <SettingsDisplayRow label="Submitted" value={submitted ?? "—"} />
                  </>
                )}
                {!declined && !left && (
                  <SettingsRow
                    label={approved ? "Leave this community" : "Withdraw from this community"}
                    description={
                      approved
                        ? "You can rejoin later while the community stays public."
                        : "This removes your membership request. You can rejoin from the waitlist later."
                    }
                  >
                    <TextButton
                      className="text-danger"
                      disabled={leave.isPending}
                      onClick={withdraw}
                    >
                      {leave.isPending
                        ? "Leaving…"
                        : approved
                          ? "Leave"
                          : "Withdraw"}
                    </TextButton>
                  </SettingsRow>
                )}
              </SettingsSection>

              <SettingsSection cardless title="Session">
                <SettingsRow
                  label="Sign out"
                  description="End your session on this device and this community."
                >
                  <TextButton disabled={signOut.isPending} onClick={handleSignOut}>
                    {signOut.isPending ? "Signing out…" : "Sign out"}
                  </TextButton>
                </SettingsRow>
              </SettingsSection>

              <SettingsSection cardless title="Delete Account">
                <SettingsRow
                  label="Delete account"
                  description="Permanently delete your account, waitlist entry, and access."
                >
                  <TextButton className="text-danger" onClick={() => setDeleteOpen(true)}>
                    Delete account
                  </TextButton>
                </SettingsRow>
              </SettingsSection>
            </div>
          </div>
        ) : (
          <div>
            <section className="border-b border-[hsl(var(--card-divider))]">
              <div className="py-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="min-w-0 text-[20px] font-medium leading-tight tracking-[-0.02em] text-foreground [overflow-wrap:anywhere] sm:text-[26px]">
                    {status.title}
                  </h1>
                  {!approved && (
                    <span
                      className={cn(
                        "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold",
                        status.tone,
                      )}
                    >
                      {status.pill}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 max-w-[62ch] text-[12.5px] leading-[1.6] text-fg-muted sm:mt-2 sm:text-[13.5px] sm:leading-[1.65]">
                  {status.body}
                </p>
              </div>

              <div className="flex items-center justify-between gap-5 border-t border-[hsl(var(--card-divider))] py-4 sm:py-5">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium leading-tight text-foreground">
                    Your position
                  </p>
                  <p className="mt-1 text-[11.5px] leading-snug text-fg-muted">
                    You move up the list when a friend confirms their email.
                  </p>
                </div>
                <p className="shrink-0 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground sm:text-[32px]">
                  {position ? `#${position.toLocaleString()}` : "—"}
                </p>
              </div>

              {referralLink && (
                <div className="border-t border-[hsl(var(--card-divider))] py-4 sm:py-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-medium leading-tight text-fg-strong">
                        Invite friends
                      </p>
                      <p className="mt-0.5 text-[12px] font-[450] leading-tight text-fg-warm">
                        Every confirmed friend moves you five spots up the list.
                      </p>
                    </div>
                    <div className="w-full min-w-0 sm:max-w-[380px]">
                      <ReferralField url={referralLink} />
                    </div>
                  </div>
                </div>
              )}
            </section>

            <div className="mt-8 min-w-0">
              <section className="min-w-0">
                {approved && config ? (
                  <div>
                    <h2 className="text-[15px] font-medium leading-tight text-foreground">
                      Updates from {name}
                    </h2>
                    <p className="mt-1 text-[12.5px] leading-snug text-fg-muted">
                      Posts from the team while the community gets ready.
                    </p>
                    <div className="mt-4">
                      <CommunityUpdatesStream
                        config={config}
                        postsData={posts}
                        dense
                        emptyLabel={`${name} has not published an update yet.`}
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <h2 className="text-[15px] font-medium leading-tight text-foreground">
                      What happens next
                    </h2>
                    <p className="mt-1 text-[12.5px] leading-snug text-fg-muted">
                      {declined
                        ? "This application is closed."
                        : left
                          ? "You can apply again from the waitlist."
                          : `The ${name} team reviews every application before granting access.`}
                    </p>
                    <div className="mt-4 rounded-[12px] border border-[hsl(var(--border))] bg-[hsl(var(--card-fill))] px-4 py-5 sm:px-5">
                      <ol>
                        <ApplicationStep
                          label="Email verified"
                          description={
                            submitted ? `Confirmed on ${submitted}.` : "Your email is confirmed."
                          }
                          state="done"
                          accent={accent}
                        />
                        <ApplicationStep
                          label="Application received"
                          description={
                            membership?.waitlistName
                              ? `Submitted through ${membership.waitlistName}.`
                              : "Your request has been submitted."
                          }
                          state="done"
                          accent={accent}
                        />
                        <ApplicationStep
                          label={
                            declined
                              ? "Review complete"
                              : left
                                ? "Application closed"
                                : "Review in progress"
                          }
                          description={
                            declined
                              ? membership?.communityRejectionReason ||
                                "The owner reviewed your request."
                              : left
                                ? "You withdrew from this community."
                                : `The team at ${name} is reviewing applications.`
                          }
                          state={declined ? "failed" : left ? "upcoming" : "current"}
                          accent={accent}
                        />
                        <ApplicationStep
                          label="Access"
                          description={
                            declined
                              ? "Access was not granted."
                              : left
                                ? "Rejoin from the waitlist to apply again."
                                : "Posting and the community stream unlock after approval."
                          }
                          state="upcoming"
                          accent={accent}
                          last
                        />
                      </ol>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </main>

      <ModalCard
        open={deleteOpen}
        onClose={closeDelete}
        size="sm"
        title="Delete account"
        description={`Permanently delete your ${name} account, remove you from its waitlist, and revoke access.`}
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={deleting}
              onClick={closeDelete}
            >
              Cancel
            </Button>
            <Button
              design="pill-destructive"
              size="sm"
              type="button"
              isLoading={deleting}
              disabled={
                deleting ||
                deleteConfirm.trim().toLowerCase() !== session.account.email.toLowerCase()
              }
              onClick={() => void deleteAccount()}
            >
              Delete account
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-[10px] border border-danger/25 bg-danger/5 px-3 py-2.5">
            <p className="text-[12px] font-medium leading-relaxed text-danger">
              This action is permanent. There is no backup or recovery.
            </p>
          </div>
          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-fg-strong">Email address</span>
            <TextInput
              value={deleteConfirm}
              onChange={(event) => setDeleteConfirm(event.target.value)}
              placeholder={session.account.email}
              size="sm"
              autoComplete="off"
              disabled={deleting}
            />
            <span className="block text-[11.5px] leading-snug text-fg-muted">
              Type {session.account.email} to confirm.
            </span>
          </label>
          {deleteError && <p className="text-[12px] text-destructive">{deleteError}</p>}
        </div>
      </ModalCard>
    </div>
  );
}
