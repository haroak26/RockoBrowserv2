import { useLocation } from "wouter";
import { ChevronRight, Gift, Share2, Users } from "lucide-react";
import { useProject } from "@/contexts/project-context";
import { Button } from "@/components/button";
import { TextButton } from "@/components/text-button";
import { EmptyState, ListSkeleton, StatCard } from "@/components/ds";
import { SettingsSection } from "@/components/settings-ui";
import { useToast } from "@/hooks/use-toast";
import { useProjectRewards, useSaveProjectRewards } from "@/hooks/use-rewards";
import { REWARD_PRESET_ICONS } from "@/lib/reward-presets";
import { MAX_REWARDS, REWARD_TYPE_META, rewardUnlockLabel, type Reward } from "@shared/rewards";

/* ─── Reward row, opens the full-page editor ─── */

function RewardRow({
  reward,
  unlocked,
  disabled,
  onOpen,
}: {
  reward: Reward;
  unlocked: number | null;
  disabled: boolean;
  onOpen: () => void;
}) {
  const meta = REWARD_TYPE_META[reward.type];
  const Icon = REWARD_PRESET_ICONS[reward.type];
  const boosts = reward.type === "position-boost" && reward.boost > 0;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onOpen}
      className="flex w-full items-center gap-3 py-[14px] text-left transition-colors hover:bg-[hsl(var(--surface-hover)/0.6)] disabled:pointer-events-none disabled:opacity-60"
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[hsl(var(--surface-hover))] text-fg-muted">
        <Icon size={15} strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium leading-tight text-fg-strong">
          {reward.title || "Untitled reward"}
        </span>
        <span className="mt-0.5 block truncate text-[12px] leading-tight text-fg-warm">
          After {rewardUnlockLabel(reward.referrals)} · {meta.label}
          {boosts ? ` · +${reward.boost} places` : ""}
        </span>
      </span>
      {unlocked !== null && (
        <span className="shrink-0 whitespace-nowrap text-[11.5px] tabular-nums text-fg-muted">
          {unlocked.toLocaleString()} unlocked
        </span>
      )}
      <ChevronRight size={15} strokeWidth={2} className="shrink-0 text-fg-faint" />
    </button>
  );
}

/* ─── Page ─── */

export default function RewardsPage() {
  const { activeProjectId } = useProject();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const rewardsQuery = useProjectRewards(activeProjectId);
  const save = useSaveProjectRewards(activeProjectId);
  const server = rewardsQuery.data;

  const rewards = server?.rewards.rewards ?? [];
  const live = rewardsQuery.data?.live ?? false;
  const stats = rewardsQuery.data?.stats;
  const busy = save.isPending;
  const unlockedTotal = (stats?.rewards ?? []).reduce((total, row) => total + row.unlocked, 0);

  const onSaveError = (error: unknown, title: string) =>
    toast({
      title,
      description: error instanceof Error ? error.message : undefined,
      variant: "destructive",
    });

  const canLaunch = rewards.some((reward) => reward.title.trim().length > 0);

  const setStatus = (status: "published" | "draft") => {
    if (!server) return;
    save.mutate(
      { ...server.rewards, status },
      {
        onSuccess: (data) =>
          toast({
            title: data.live ? "Rewards are live" : "Rewards paused",
            description: data.live
              ? "Members now see these rewards after they verify."
              : "Rewards are hidden from members until you launch again.",
            variant: "success",
          }),
        onError: (error) => onSaveError(error, "Could not update rewards"),
      },
    );
  };

  return (
    <div className="h-full flex flex-col overflow-y-auto">
      <div className="flex-1 px-4 sm:px-6 md:px-8 pt-10 pb-8 sm:pt-14 sm:pb-12 max-w-5xl mx-auto w-full">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="min-w-0">
            <h1 className="font-sans text-[15px] font-medium leading-tight text-foreground truncate">
              Rewards
            </h1>
            <p className="mt-0.5 text-[12px] font-[450] leading-snug text-fg-warm">
              Bring X confirmed referrals, unlock a reward.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {live ? (
              <Button
                design="pill-secondary"
                size="xs"
                className="rounded-full"
                isLoading={busy}
                onClick={() => setStatus("draft")}
              >
                Pause
              </Button>
            ) : canLaunch ? (
              <Button
                design="pill"
                size="xs"
                className="rounded-full"
                isLoading={busy}
                onClick={() => setStatus("published")}
              >
                Launch rewards
              </Button>
            ) : null}
          </div>
        </div>

        {rewardsQuery.isError ? (
          <EmptyState
            icon={Gift}
            title="Couldn't load rewards"
            description="Something went wrong while fetching this workspace's rewards."
            actions={
              <Button design="pill-secondary" size="sm" onClick={() => rewardsQuery.refetch()}>
                Try again
              </Button>
            }
          />
        ) : rewardsQuery.isLoading || !server ? (
          <div className="py-6">
            <ListSkeleton rows={4} />
          </div>
        ) : (
          <>
            <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <StatCard
                label="Verified members"
                value={(stats?.confirmedSubscribers ?? 0).toLocaleString()}
                icon={Users}
                tone="info"
              />
              <StatCard
                label="Confirmed referrals"
                value={(stats?.referrals ?? 0).toLocaleString()}
                icon={Share2}
                tone="success"
              />
              <StatCard
                label="Reward unlocks"
                value={unlockedTotal.toLocaleString()}
                icon={Gift}
                tone="brand"
              />
            </div>

            <SettingsSection
              cardless
              title="Reward rules"
              className="mb-8"
              action={
                <TextButton
                  disabled={busy || rewards.length >= MAX_REWARDS}
                  onClick={() => setLocation("/workspaces/rewards/new")}
                >
                  Add Reward
                </TextButton>
              }
            >
              {rewards.length === 0 ? (
                <div className="py-[14px]">
                  <p className="text-[12.5px] leading-relaxed text-fg-muted">
                    No rewards yet. Add a rule like “bring 3 confirmed referrals, get 25 places up
                    the list” or “bring 5 confirmed referrals, get a coupon code”.
                  </p>
                </div>
              ) : (
                rewards.map((reward) => (
                  <RewardRow
                    key={reward.id}
                    reward={reward}
                    unlocked={
                      stats?.rewards.find((entry) => entry.id === reward.id)?.unlocked ?? null
                    }
                    disabled={busy}
                    onOpen={() => setLocation(`/workspaces/rewards/${reward.id}`)}
                  />
                ))
              )}
            </SettingsSection>
          </>
        )}
      </div>
    </div>
  );
}
