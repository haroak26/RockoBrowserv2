import { FittedScreen } from "../Frame";

const REWARDS = [
  { referrals: 3, title: "25 places up the list", meta: "Position boost", unlocked: true },
  { referrals: 5, title: "20% off for 3 months", meta: "Coupon code · EARLY20", unlocked: false },
  { referrals: 10, title: "Top of the waitlist", meta: "Position boost · +100 places", unlocked: false },
];

/** The member reward ladder: bring X referrals, unlock the next reward. */
export default function ReferralsPreview() {
  return (
    <FittedScreen designWidth={1000}>
      <div className="h-full w-full overflow-hidden bg-page px-10 py-8">
        <div className="mx-auto max-w-[760px]">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[15px] font-medium text-foreground">Referral rewards</p>
              <p className="mt-0.5 text-[12.5px] text-fg-muted">
                Bring confirmed referrals, unlock the next reward.
              </p>
            </div>
            <span className="text-[12px] font-medium text-fg-muted tabular-nums">
              3 confirmed
            </span>
          </div>

          <div className="mt-4 overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
            <div className="flex items-center gap-3 border-b border-[hsl(var(--card-divider))] bg-surface-subtle/50 px-4 py-2 text-[11px] font-medium uppercase tracking-[0.08em] text-fg-subtle">
              <span className="w-16 shrink-0">Unlock</span>
              <span className="flex-1">Reward</span>
              <span className="shrink-0">Status</span>
            </div>

            <div className="divide-y divide-[hsl(var(--card-divider))]">
              {REWARDS.map((reward) => (
                <div key={reward.title} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-16 shrink-0 text-[11.5px] font-medium tabular-nums text-fg-muted">
                    {reward.referrals} refs
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-foreground">
                      {reward.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-fg-faint">
                      {reward.meta}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 text-[11.5px] font-medium ${
                      reward.unlocked ? "text-success" : "text-fg-faint"
                    }`}
                  >
                    {reward.unlocked ? "Unlocked" : "Locked"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </FittedScreen>
  );
}
