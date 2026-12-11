import { useState } from "react";
import { Check } from "lucide-react";
import { ModalCard } from "@/components/ds";
import { Button } from "@/components/button";
import { SettingsDisplayRow, SettingsRow, SettingsSection } from "@/components/settings-ui";
import type { CommunityApproval, CommunityVisibility } from "@shared/community";

function launchDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function LaunchPoint({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
        <Check size={11} strokeWidth={3} />
      </span>
      <span className="text-[12px] font-[450] leading-snug text-fg-soft">{children}</span>
    </li>
  );
}

export function CommunityLaunchSection({
  communityName,
  launchedAt,
  memberCount,
  pendingCount,
  approval,
  visibility,
  membersCanPost,
  stage,
  launching,
  disabled,
  onLaunch,
  onVisibilityChange,
}: {
  communityName: string;
  launchedAt: string | null;
  memberCount: number;
  pendingCount: number;
  approval: CommunityApproval;
  visibility: CommunityVisibility;
  membersCanPost: boolean;
  stage: "collect" | "live";
  launching: boolean;
  disabled?: boolean;
  onLaunch: () => Promise<boolean>;
  onVisibilityChange: (visibility: CommunityVisibility) => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const launched = Boolean(launchedAt);
  const date = launchDate(launchedAt);
  const hasWaitingMembers = approval === "on_launch" && pendingCount > 0;
  const collectPublic = visibility === "public" && stage === "collect";
  const publicCopy = collectPublic
    ? "Your waitlist subscribers can read the board. It opens to everyone when you go live."
    : "Anyone with the link can read the board.";
  const visibilityCopy =
    visibility === "private"
      ? "Only approved members and your workspace team can read the board."
      : publicCopy;
  const launchAudienceCopy =
    visibility === "private"
      ? "Launching opens the board to approved members only."
      : collectPublic
        ? "Launching opens the board to your waitlist subscribers. It opens to everyone when you go live."
        : "Launching opens the board to everyone.";
  const joinSummary =
    approval === "manual"
      ? "Requests wait for your approval."
      : approval === "on_launch"
        ? "They join when you launch."
        : "They join automatically when they confirm.";
  const membersLabel = `${pendingCount.toLocaleString()} confirmed member${
    pendingCount === 1 ? "" : "s"
  }`;

  const confirm = async () => {
    const ok = await onLaunch();
    if (ok) setConfirmOpen(false);
  };

  const closeConfirm = () => {
    if (!launching) setConfirmOpen(false);
  };

  return (
    <>
      <SettingsSection
        cardless
        title="Launch"
        action={
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-fg-soft">
            <span
              className={
                launched
                  ? "h-1.5 w-1.5 rounded-full bg-success shadow-[0_0_0_3px_hsl(var(--success)/0.14)]"
                  : "h-1.5 w-1.5 rounded-full bg-fg-faint shadow-[0_0_0_3px_hsl(var(--foreground)/0.05)]"
              }
            />
            {launched ? "Launched" : "Pre-launch"}
          </span>
        }
      >
        {launched ? (
          <>
            <SettingsDisplayRow
              label="Launch date"
              description={`${visibilityCopy} Member posting is ${
                membersCanPost ? "on" : "off"
              }.`}
              value={date ?? "Recently"}
            />
            <SettingsRow
              label="Visibility"
              description={collectPublic ? "Public to waitlist subscribers until you go live." : visibilityCopy}
            >
              <div className="flex gap-2">
                <Button
                  design={visibility === "public" ? "pill" : "pill-secondary"}
                  size="xs"
                  disabled={disabled}
                  onClick={() => onVisibilityChange("public")}
                >
                  Public
                </Button>
                <Button
                  design={visibility === "private" ? "pill" : "pill-secondary"}
                  size="xs"
                  disabled={disabled}
                  onClick={() => onVisibilityChange("private")}
                >
                  Private
                </Button>
              </div>
            </SettingsRow>
            {hasWaitingMembers ? (
              <SettingsRow
                stack
                label="Waiting members"
                description={`${membersLabel} confirmed while the community was private.`}
              >
                <Button
                  design="pill-secondary"
                  size="xs"
                  isLoading={launching}
                  disabled={disabled}
                  onClick={() => setConfirmOpen(true)}
                >
                  Admit members
                </Button>
              </SettingsRow>
            ) : null}
          </>
        ) : (
          <>
            <div className="py-[12px]">
              <p className="text-[13.5px] font-medium leading-tight text-fg-strong">
                Your community hasn't launched yet
              </p>
              <p className="mt-1 max-w-[54ch] text-[12px] font-[450] leading-relaxed text-fg-warm">
                {memberCount > 0
                  ? `${memberCount.toLocaleString()} confirmed member${
                      memberCount === 1 ? "" : "s"
                    } can already sign in and read your posts and updates.`
                  : "Confirmed waitlist members can already sign in and read your posts and updates."}{" "}
                {launchAudienceCopy}
              </p>
              <p className="mt-2 text-[12px] font-[450] leading-snug text-fg-warm">
                <span className="font-medium text-fg-strong">New members:</span> {joinSummary}
              </p>
              <div className="mt-3">
                <SettingsRow
                  label="Who can read it?"
                  description={visibilityCopy}
                >
                  <div className="flex gap-2">
                    <Button
                      design={visibility === "public" ? "pill" : "pill-secondary"}
                      size="xs"
                      disabled={disabled}
                      onClick={() => onVisibilityChange("public")}
                    >
                      Public
                    </Button>
                    <Button
                      design={visibility === "private" ? "pill" : "pill-secondary"}
                      size="xs"
                      disabled={disabled}
                      onClick={() => onVisibilityChange("private")}
                    >
                      Private
                    </Button>
                  </div>
                </SettingsRow>
              </div>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                <LaunchPoint>
                  {visibility === "private"
                    ? "Approved members and your team can read the board"
                    : collectPublic
                      ? "Your waitlist subscribers can read the board"
                      : "Anyone with the link can read the board"}
                </LaunchPoint>
                <LaunchPoint>Member posting turns on</LaunchPoint>
                <LaunchPoint>
                  {hasWaitingMembers
                    ? `${membersLabel} admitted and emailed`
                    : "Existing members keep their access"}
                </LaunchPoint>
                <LaunchPoint>Waitlists and referrals keep working</LaunchPoint>
              </ul>
            </div>
            <div className="-mx-[12px] bg-surface-hover/20 px-3 py-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium leading-tight text-fg-strong">
                    Ready to launch?
                  </p>
                  <p className="mt-0.5 text-[12px] font-[450] leading-snug text-fg-warm">
                    You can make the board private again later. Members and posts are never deleted.
                  </p>
                </div>
                <Button
                  design="pill"
                  size="xs"
                  className="w-full shrink-0 sm:w-auto"
                  disabled={disabled}
                  isLoading={launching}
                  onClick={() => setConfirmOpen(true)}
                >
                  Launch
                </Button>
              </div>
            </div>
          </>
        )}
      </SettingsSection>

      <ModalCard
        open={confirmOpen}
        onClose={closeConfirm}
        size="sm"
        title={launched ? "Admit waiting members?" : `Launch ${communityName}?`}
        description={
          launched
            ? "The community's visibility and access settings stay exactly as they are."
            : `${launchAudienceCopy} Member posting turns on. Confirmed members keep the access they already have.`
        }
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={launching}
              onClick={closeConfirm}
            >
              Cancel
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              isLoading={launching}
              disabled={disabled}
              onClick={() => void confirm()}
            >
              {launched ? "Admit members" : "Launch"}
            </Button>
          </>
        }
      >
        <ul className="space-y-2.5">
          {launched ? (
            <>
              <LaunchPoint>
                {membersLabel} will be admitted and emailed their sign-in details.
              </LaunchPoint>
              <LaunchPoint>Nobody else is added to the community.</LaunchPoint>
            </>
          ) : (
            <>
              <LaunchPoint>
                {visibility === "private"
                  ? "Approved members and your team can read the board."
                  : collectPublic
                    ? "Your waitlist subscribers can read the board now; it opens to everyone when you go live."
                    : "Anyone with the link can read the board."}
              </LaunchPoint>
              <LaunchPoint>Members can start posting in the stream.</LaunchPoint>
              <LaunchPoint>
                {hasWaitingMembers
                  ? `${membersLabel} will be admitted and emailed.`
                  : "Confirmed members keep their existing access."}
              </LaunchPoint>
              <LaunchPoint>Your waitlists and referral links keep working.</LaunchPoint>
            </>
          )}
        </ul>
      </ModalCard>
    </>
  );
}
