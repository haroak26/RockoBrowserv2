import { useEffect, useState } from "react";
import { useLocation, useParams } from "wouter";
import { Check, Gift, Trash2 } from "lucide-react";
import { useProject } from "@/contexts/project-context";
import { Button } from "@/components/button";
import { EmptyState, ListSkeleton } from "@/components/ds";
import { ReviewPageShell } from "@/components/review/bits";
import { TextButton } from "@/components/text-button";
import {
  SettingsLargeTextRow,
  SettingsSaveBar,
  SettingsSection,
  SettingsTextRow,
} from "@/components/settings-ui";
import { useToast } from "@/hooks/use-toast";
import { useProjectRewards, useSaveProjectRewards } from "@/hooks/use-rewards";
import { REWARD_PRESET_ICONS } from "@/lib/reward-presets";
import { cn } from "@/lib/utils";
import {
  MAX_REWARD_BOOST,
  MAX_REWARD_CODE,
  MAX_REWARD_DESCRIPTION,
  MAX_REWARD_THRESHOLD,
  MAX_REWARD_TITLE,
  MAX_REWARD_URL,
  MAX_REWARDS,
  REWARD_TYPE_META,
  REWARD_TYPES,
  rewardUnlockLabel,
  type Reward,
  type RewardType,
} from "@shared/rewards";

const REWARD_STEPS = [
  "Reward type",
  "What members get",
  "When it unlocks",
  "Preview",
] as const;

function newRewardId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `reward_${Math.random().toString(36).slice(2, 10)}`;
}

function cleanInt(value: string, fallback: number, max: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

/**
 * Full-page reward editor for /projects/rewards/new and
 * /projects/rewards/:id. Every reward is one rule: bring X confirmed
 * referrals and unlock a position boost or a coupon code.
 */
export default function RewardEditorPage() {
  const params = useParams<{ id?: string }>();
  const rewardId = params.id && params.id !== "new" ? params.id : null;
  const isNew = !rewardId;
  const [, setLocation] = useLocation();
  const { activeProjectId } = useProject();
  const { toast } = useToast();
  const rewardsQuery = useProjectRewards(activeProjectId);
  const save = useSaveProjectRewards(activeProjectId);
  const server = rewardsQuery.data;

  const [form, setForm] = useState<Reward | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (form || !server) return;
    if (rewardId) {
      const found = server.rewards.rewards.find((entry) => entry.id === rewardId);
      if (found) setForm({ ...found });
      return;
    }
    const nextReferrals =
      server.rewards.rewards.reduce((max, reward) => Math.max(max, reward.referrals), 0) + 1;
    setForm({
      id: newRewardId(),
      referrals: Math.max(3, nextReferrals),
      title: "",
      description: "",
      type: "position-boost",
      code: "",
      url: "",
      boost: 25,
    });
  }, [form, server, rewardId]);

  const serverReward = rewardId
    ? server?.rewards.rewards.find((entry) => entry.id === rewardId) ?? null
    : null;
  const missing = !rewardsQuery.isLoading && Boolean(server) && Boolean(rewardId) && !serverReward;
  const dirty = isNew
    ? Boolean(form)
    : Boolean(form && serverReward && JSON.stringify(form) !== JSON.stringify(serverReward));
  const busy = save.isPending;

  const update = (patch: Partial<Reward>) =>
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));

  const applyPreset = (type: RewardType) => update({ type });

  const resetDraft = () => {
    if (isNew) {
      setLocation("/workspaces/rewards");
      return;
    }
    if (serverReward) setForm({ ...serverReward });
  };

  const onSave = () => {
    if (!form || !server) return;
    if (!form.title.trim()) {
      toast({
        title: "Add a reward title",
        description: "Members see this as the thing they unlock.",
        variant: "destructive",
      });
      return;
    }
    const next: Reward = { ...form, title: form.title.trim() };
    const list = isNew
      ? [...server.rewards.rewards, next]
      : server.rewards.rewards.map((entry) => (entry.id === next.id ? next : entry));
    if (isNew && list.length > MAX_REWARDS) {
      toast({ title: `You can have up to ${MAX_REWARDS} rewards`, variant: "destructive" });
      return;
    }
    save.mutate(
      { ...server.rewards, rewards: list },
      {
        onSuccess: () => {
          toast({
            title: isNew ? "Reward added" : "Reward saved",
            description: server.live
              ? "Members will see it as soon as they reach the referral target."
              : "Publish your rewards when you're ready for members to see them.",
            variant: "success",
          });
          setLocation("/workspaces/rewards");
        },
        onError: (error) =>
          toast({
            title: "Could not save reward",
            description: error instanceof Error ? error.message : undefined,
            variant: "destructive",
          }),
      },
    );
  };

  const onRemove = () => {
    if (!server || !rewardId) return;
    save.mutate(
      {
        ...server.rewards,
        rewards: server.rewards.rewards.filter((entry) => entry.id !== rewardId),
      },
      {
        onSuccess: () => {
          toast({ title: "Reward removed", variant: "success" });
          setLocation("/workspaces/rewards");
        },
        onError: (error) =>
          toast({
            title: "Could not remove reward",
            description: error instanceof Error ? error.message : undefined,
            variant: "destructive",
          }),
      },
    );
  };

  if (rewardsQuery.isError || missing) {
    return (
      <ReviewPageShell
        title="Rewards"
        description="Bring X confirmed referrals, unlock a reward."
        back={{ href: "/workspaces/rewards", label: "Rewards" }}
        maxWidth="max-w-3xl"
      >
        <EmptyState
          icon={Gift}
          title={missing ? "Reward not found" : "Couldn't load rewards"}
          description={
            missing
              ? "It may have been removed from this workspace."
              : "Something went wrong while fetching this workspace's rewards."
          }
          actions={
            <Button
              design="pill-secondary"
              size="sm"
              onClick={() =>
                missing ? setLocation("/workspaces/rewards") : void rewardsQuery.refetch()
              }
            >
              {missing ? "Back to rewards" : "Try again"}
            </Button>
          }
        />
      </ReviewPageShell>
    );
  }

  if (!form || rewardsQuery.isLoading) {
    return (
      <ReviewPageShell
        title="Rewards"
        description="Bring X confirmed referrals, unlock a reward."
        back={{ href: "/workspaces/rewards", label: "Rewards" }}
        maxWidth="max-w-3xl"
      >
        <ListSkeleton rows={5} />
      </ReviewPageShell>
    );
  }

  const meta = REWARD_TYPE_META[form.type];
  const RewardIcon = REWARD_PRESET_ICONS[form.type];
  const canSave = isNew ? form.title.trim().length > 0 : dirty;

  return (
    <ReviewPageShell
      title={isNew ? "New reward" : form.title.trim() || "Edit reward"}
      description={
        isNew
          ? "Set one rule: bring X confirmed referrals, unlock the reward."
          : "Changes go live the moment you save them."
      }
      back={{ href: "/workspaces/rewards", label: "Rewards" }}
      maxWidth="max-w-3xl"
      actions={
        !isNew ? (
          <Button
            design="pill-ghost"
            size="xs"
            icon={Trash2}
            disabled={busy}
            onClick={onRemove}
          >
            Remove
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-8 pb-8">
        {step === 0 && (
        <SettingsSection cardless title="Reward type">
          {REWARD_TYPES.map((type) => {
            const typeMeta = REWARD_TYPE_META[type];
            const Icon = REWARD_PRESET_ICONS[type];
            const active = form.type === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => applyPreset(type)}
                aria-pressed={active}
                className={cn(
                  "flex w-full items-center gap-3 py-3 pl-2 pr-2 text-left transition-colors",
                  active ? "text-foreground" : "text-fg-muted hover:bg-surface-hover/40",
                )}
              >
                <Icon size={15} strokeWidth={1.9} className="shrink-0 text-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-foreground">
                    {typeMeta.label}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-warm">
                    {typeMeta.hint}
                  </span>
                </span>
                <span
                  className={cn(
                    "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                    active
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border-strong",
                  )}
                >
                  {active ? <Check size={10} strokeWidth={3} /> : null}
                </span>
              </button>
            );
          })}
        </SettingsSection>
        )}

        {step === 1 && (
        <SettingsSection cardless title="What members get">
          <SettingsTextRow
            label="Title"
            description="The promise members see on the confirmation page and in emails."
            value={form.title}
            maxLength={MAX_REWARD_TITLE}
            placeholder={
              form.type === "position-boost"
                ? "e.g. 25 places up the list"
                : "e.g. 20% off for 3 months"
            }
            onChange={(event) => update({ title: event.target.value })}
          />
          <SettingsLargeTextRow
            label="Description"
            description="Optional context shown under the reward."
            value={form.description}
            rows={3}
            placeholder="What is it, and how do members use it?"
            onChange={(event) =>
              update({ description: event.target.value.slice(0, MAX_REWARD_DESCRIPTION) })
            }
          />
          {meta.boostLabel && (
            <SettingsTextRow
              label={meta.boostLabel}
              description="Extra places granted on top of the five-per-referral boost."
              type="number"
              value={String(form.boost)}
              suffix="places"
              onChange={(event) =>
                update({ boost: cleanInt(event.target.value, 1, MAX_REWARD_BOOST) })
              }
            />
          )}
          {meta.codeLabel && (
            <SettingsTextRow
              label={meta.codeLabel}
              description="Optional code members use to redeem it."
              value={form.code}
              maxLength={MAX_REWARD_CODE}
              placeholder={meta.codePlaceholder}
              onChange={(event) => update({ code: event.target.value.toUpperCase() })}
            />
          )}
          {meta.urlLabel && (
            <SettingsTextRow
              label={meta.urlLabel}
              description="Optional link for claiming the reward."
              value={form.url}
              maxLength={MAX_REWARD_URL}
              placeholder={meta.urlPlaceholder}
              onChange={(event) => update({ url: event.target.value })}
            />
          )}
        </SettingsSection>
        )}

        {step === 2 && (
        <SettingsSection cardless title="When it unlocks">
          <SettingsTextRow
            label="Confirmed referrals needed"
            description="Counted when a referred member confirms their email."
            type="number"
            value={String(form.referrals)}
            suffix="referrals"
            onChange={(event) =>
              update({
                referrals: cleanInt(event.target.value, 1, MAX_REWARD_THRESHOLD),
              })
            }
          />
        </SettingsSection>
        )}

        {step === 3 && (
          <div>
            <div className="flex items-end justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-[15px] font-medium leading-tight text-foreground">
                  Member reward
                </h2>
                <p className="mt-0.5 text-[12px] leading-snug text-fg-warm">
                  How this reward appears on the confirmation page once it unlocks.
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-[hsl(var(--card-divider))] px-2.5 py-1 text-[10.5px] font-medium text-fg-muted">
                Preview
              </span>
            </div>

            <div className="mt-4 overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
              <div className="px-4 py-4 sm:px-5">
                <p className="text-[12.5px] font-medium leading-tight text-foreground">
                  Referral rewards
                </p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-fg-muted">
                  You&apos;ve brought {form.referrals} confirmed referral
                  {form.referrals === 1 ? "" : "s"} so far.
                </p>

                <div className="mt-3.5 rounded-[10px] border border-[hsl(var(--card-divider))] px-3.5 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 gap-2.5">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand/10 text-brand">
                        <RewardIcon size={14} strokeWidth={1.9} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium leading-tight text-foreground">
                          {form.title.trim() || "Untitled reward"}
                        </p>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-fg-muted">
                          {form.description.trim() ||
                            "Members see this description under the reward."}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {form.type === "position-boost" && (
                            <span className="inline-flex items-center rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-medium text-fg-strong">
                              +{form.boost} place{form.boost === 1 ? "" : "s"} up
                            </span>
                          )}
                          {form.type === "coupon" && form.code.trim() && (
                            <code className="inline-flex items-center rounded-[6px] border border-[hsl(var(--card-divider))] bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] text-foreground">
                              {form.code.trim()}
                            </code>
                          )}
                          {form.type === "coupon" && form.url.trim() && (
                            <span className="text-[10.5px] text-fg-muted">Redeem link</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] font-semibold text-success">
                      Unlocked
                    </span>
                  </div>

                  <div className="mt-3">
                    <div className="h-1 overflow-hidden rounded-full bg-surface-hover">
                      <div className="h-full w-full rounded-full bg-brand" />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-fg-faint">
                      <span>
                        {form.referrals} / {form.referrals} referral
                        {form.referrals === 1 ? "" : "s"}
                      </span>
                      <span>{meta.label}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <p className="mt-2.5 text-[11.5px] leading-relaxed text-fg-faint">
              Members see this reward unlocked once they reach {rewardUnlockLabel(form.referrals)}.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[hsl(var(--card-divider))] pt-4">
          {step > 0 ? (
            <TextButton
              onClick={() => setStep((current) => Math.max(0, current - 1))}
              className="text-fg-muted"
            >
              Back: {REWARD_STEPS[step - 1]}
            </TextButton>
          ) : (
            <span />
          )}
          {step < REWARD_STEPS.length - 1 ? (
            <TextButton
              onClick={() =>
                setStep((current) => Math.min(REWARD_STEPS.length - 1, current + 1))
              }
            >
              Next: {REWARD_STEPS[step + 1]}
            </TextButton>
          ) : null}
        </div>

        {step === REWARD_STEPS.length - 1 && (
          <SettingsSaveBar
            onSave={onSave}
            onCancel={resetDraft}
            isSaving={busy}
            hasChanges={canSave}
            saveLabel={isNew ? "Add reward" : "Save"}
            className="mt-0"
          />
        )}
      </div>
    </ReviewPageShell>
  );
}
