import { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { TextButton } from "@/components/text-button";
import { BlockProgress } from "@/components/ds";
import { useToast } from "@/hooks/use-toast";
import { planQueryKey, usePlan } from "@/hooks/use-user";
import { PLAN_LIMITS, type PlanTier } from "@shared/schema";
import { WAITLIST_MAX_FIELDS } from "@shared/waitlist";

/**
 * Billing for one workspace. Plans, payment details and usage are all scoped to
 * the workspace the settings page is showing, accounts no longer carry a plan.
 */
export function ProjectBillingSection({
  projectId,
  canManage,
}: {
  projectId: string;
  canManage: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: planInfo } = usePlan(projectId);

  const currentPlan: PlanTier = planInfo?.plan ?? "free";
  const limits = planInfo?.limits ?? PLAN_LIMITS[currentPlan] ?? PLAN_LIMITS.free;
  const price = limits.prices.monthly;
  const paused = Boolean(planInfo?.paused);
  const renewsLabel = planInfo?.renewsAt
    ? new Date(planInfo.renewsAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : null;

  const paidTiers: PlanTier[] = ["pro", "team"];

  // Stripe sends the browser back here after checkout.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const state = params.get("billing");
    if (!state) return;
    if (state === "success") {
      toast({ title: "Subscription active!", description: "Your new plan is live for this workspace.", variant: "success" });
      void queryClient.invalidateQueries({ queryKey: planQueryKey(projectId) });
    } else if (state === "cancelled") {
      toast({ title: "Checkout cancelled" });
    }
    window.history.replaceState({}, "", window.location.pathname);
  }, [projectId, queryClient, toast]);

  const checkoutMutation = useMutation({
    mutationFn: async ({ plan }: { plan: PlanTier }) => {
      const r = await fetch("/api/billing/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "include", body: JSON.stringify({ projectId, plan }),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({ message: "Failed to create checkout session" }));
        throw new Error(err.message ?? "Failed to create checkout session");
      }
      return r.json() as Promise<{ url?: string; ok?: boolean; message?: string }>;
    },
    onSuccess: (d) => {
      if (d.url) { window.location.href = d.url; return; }
      if (d.ok) {
        toast({ title: "Plan updated", description: d.message, variant: "success" });
        queryClient.invalidateQueries({ queryKey: planQueryKey(projectId) });
        return;
      }
      toast({ title: "Billing unavailable", variant: "destructive" });
    },
    onError: (err) => toast({ title: "Billing unavailable", description: (err as Error).message, variant: "destructive" }),
  });

  const pauseMutation = useMutation({
    mutationFn: async (nextPaused: boolean) => {
      const r = await fetch(`/api/billing/${nextPaused ? "pause" : "resume"}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "include", body: JSON.stringify({ projectId }),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({ message: "Failed to update subscription" }));
        throw new Error(err.message ?? "Failed to update subscription");
      }
      return r.json() as Promise<{ ok: boolean; paused: boolean }>;
    },
    onSuccess: (_data, nextPaused) => {
      toast({
        title: nextPaused ? "Subscription paused" : "Subscription resumed",
        description: nextPaused
          ? "No invoices will be collected until you resume."
          : "Billing is active again.",
        variant: "success",
      });
      queryClient.invalidateQueries({ queryKey: planQueryKey(projectId) });
    },
    onError: (err) =>
      toast({
        title: "Could not update the subscription",
        description: (err as Error).message,
        variant: "destructive",
      }),
  });

  const portalMutation = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/billing/portal", {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "include", body: JSON.stringify({ projectId }),
      });
      if (!r.ok) throw new Error("Failed");
      return r.json() as Promise<{ url: string }>;
    },
    onSuccess: (d) => { if (d.url) window.location.href = d.url; },
    onError: (err) => toast({ title: "Portal unavailable", description: (err as Error).message, variant: "destructive" }),
  });

  return (
    <div className="space-y-6">
      <section className="w-full">
        <div className="flex items-end justify-between gap-3">
          <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
            Current Plan
          </h2>
          {canManage && (
            <TextButton
              className="inline-flex shrink-0 items-center gap-1"
              onClick={() => portalMutation.mutate()}
              disabled={portalMutation.isPending}
            >
              {portalMutation.isPending ? "Opening…" : "Manage Subscription"}
              <ArrowRight size={12} />
            </TextButton>
          )}
        </div>
        <div className="mt-1.5 flex flex-col gap-4 border-y border-[hsl(var(--card-divider))] py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[13.5px] font-medium text-foreground">{limits.label} plan</p>
            <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">
              {price === 0
                ? "Free forever"
                : paused
                  ? "Paused · no invoices are being collected"
                  : planInfo?.cancelAtPeriodEnd
                    ? renewsLabel
                      ? `Cancels ${renewsLabel}`
                      : "Cancels at the end of the period"
                    : renewsLabel
                      ? `Renews ${renewsLabel} · Billed monthly`
                      : "Billed monthly"}
            </p>
          </div>
          <span className="shrink-0 text-[15px] font-semibold tabular-nums text-foreground">
            ${price}
            <span className="ml-0.5 text-[12px] font-normal text-fg-muted">/mo</span>
          </span>
        </div>
      </section>

      {canManage && currentPlan !== "free" && planInfo?.status && !planInfo.cancelAtPeriodEnd && (
        <section>
          <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
            Billing status
          </h2>
          <div className="mt-1.5 flex flex-col gap-4 border-y border-[hsl(var(--card-divider))] py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium text-foreground">
                {paused ? "Subscription paused" : "Subscription active"}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">
                {paused
                  ? "No invoices are collected while paused. Resume whenever you are ready."
                  : "Pause billing without cancelling your plan."}
              </p>
            </div>
            <TextButton
              className="shrink-0"
              onClick={() => pauseMutation.mutate(!paused)}
              disabled={pauseMutation.isPending}
            >
              {pauseMutation.isPending
                ? paused
                  ? "Resuming…"
                  : "Pausing…"
                : paused
                  ? "Resume subscription"
                  : "Pause subscription"}
            </TextButton>
          </div>
        </section>
      )}

      {canManage ? (
        <section>
          <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
            Change Plan
          </h2>
          <div className="mt-1.5 divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
            {paidTiers.map((key) => {
              const tierLimits = PLAN_LIMITS[key];
              const isCurrent = key === currentPlan;
              return (
                <div key={key} className="flex items-center justify-between gap-4 py-3.5">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-foreground">{tierLimits.label}</p>
                    <p className="mt-0.5 text-[12px] text-fg-muted">
                      ${tierLimits.prices.monthly}/mo
                    </p>
                  </div>
                  <TextButton
                    onClick={() => checkoutMutation.mutate({ plan: key })}
                    disabled={isCurrent || checkoutMutation.isPending}
                  >
                    {isCurrent
                      ? "Current plan"
                      : checkoutMutation.isPending
                        ? "Selecting…"
                        : "Select"}
                  </TextButton>
                </div>
              );
            })}
          </div>
          <a
            href="https://stripe.com/gb/climate"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 flex items-center justify-center gap-2.5 rounded-[8px] bg-[hsl(var(--stone))] px-3 py-2.5 text-center text-[12px] leading-snug text-fg-muted transition-colors hover:text-foreground"
          >
            <img
              src="/stripe-climate.svg"
              alt=""
              aria-hidden="true"
              className="h-4 w-4 shrink-0"
            />
            <span>
              1.5% of your subscription goes towards removing carbon from the atmosphere through{" "}
              <span className="font-medium text-foreground underline underline-offset-2">Stripe Climate</span>.
            </span>
          </a>
        </section>
      ) : (
        <p className="text-[13px] text-fg-muted">
          Only the workspace owner can change the plan.
        </p>
      )}
    </div>
  );
}

export function ProjectUsageSection({ projectId }: { projectId: string }) {
  const { data: planInfo } = usePlan(projectId);
  const currentPlan: PlanTier = planInfo?.plan ?? "free";
  const limits = planInfo?.limits ?? PLAN_LIMITS[currentPlan] ?? PLAN_LIMITS.free;
  const usage = planInfo?.usage;
  const domainLimit: number | "unlimited" =
    limits.customWaitlistDomains === "unlimited" || limits.customCommunityDomains === "unlimited"
      ? "unlimited"
      : limits.customWaitlistDomains + limits.customCommunityDomains;

  return (
    <section>
      <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">Usage</h2>
      <div className="mt-1.5 divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
        <UsageLine
          label="Waitlists"
          description="Waitlists in this workspace."
          current={usage?.waitlists ?? 0}
          limit={limits.waitlists}
        />
        <UsageLine
          label="Members"
          description="Verified and unverified people across this workspace's waitlists."
          current={usage?.subscribers ?? 0}
          limit={limits.subscribers}
        />
        <UsageLine
          label="Form Fields"
          description={`Fields on the largest signup form. Maximum ${WAITLIST_MAX_FIELDS} per form.`}
          current={usage?.formFields ?? 0}
          limit={WAITLIST_MAX_FIELDS}
        />
        <UsageLine
          label="Arc Triage"
          description="Arc Triage requests used today."
          current={usage?.autoTriageRequests ?? 0}
          limit={limits.autoTriageRequests}
        />
        <UsageLine
          label="Custom Domains"
          description="Domains connected to this workspace's waitlists and communities."
          current={usage?.domains ?? 0}
          limit={domainLimit}
        />
      </div>
    </section>
  );
}

function UsageLine({
  current,
  limit,
  label,
  description,
}: {
  current: number;
  limit: number | "unlimited";
  label: string;
  description?: string;
}) {
  const unlimited = limit === "unlimited";
  const notIncluded = limit === 0;
  const pct = !unlimited && !notIncluded ? Math.min((current / limit) * 100, 100) : 0;

  return (
    <div className="py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium leading-tight text-foreground">{label}</p>
          {description && (
            <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">{description}</p>
          )}
        </div>
        <span className="shrink-0 text-[12.5px] font-medium tabular-nums text-foreground">
          {notIncluded ? (
            <span className="text-fg-muted">Not on this plan</span>
          ) : (
            <>
              {current.toLocaleString()}
              <span className="text-fg-muted">
                {" / "}
                {unlimited ? "Unlimited" : limit.toLocaleString()}
              </span>
            </>
          )}
        </span>
      </div>
      {!unlimited && !notIncluded && (
        <div className="mt-2.5">
          <BlockProgress percent={pct} label={`${label} usage`} />
        </div>
      )}
    </div>
  );
}
