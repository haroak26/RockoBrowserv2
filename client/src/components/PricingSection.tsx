import { Link } from "wouter";
import { AuthButton } from "@/components/AuthButton";
import { Button } from "@/components/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { usePlan, useUser } from "@/hooks/use-user";
import { useProject } from "@/contexts/project-context";
import { useAuthLinks } from "@/hooks/use-auth-enabled";
import { useToast } from "@/hooks/use-toast";
import { PLAN_LIMITS, type PlanTier } from "@shared/schema";

type CurrentPlan = PlanTier;

type Tier = {
  key: PlanTier;
  description: string;
  features: string[];
  /**
   * The honest reason to move up. It sits under the list so Free reads as a
   * finished product with a ceiling, not a trial that expires.
   */
  note?: string;
};

// Tier keys map to: free=Free, pro=Basic, team=Business.
// The lists only promise what the server actually enforces (waitlists,
// member posts, custom domains, branding) plus what each tier is for, so the
// page cannot drift away from the product the way a feature matrix does.
const TIERS: Tier[] = [
  {
    key: "free",
    description: "The whole loop, free forever.",
    features: [
      "1 waitlist and 1 community",
      "Your own branding, logo and colours",
      "Basic referrals, roadmap and changelog",
      "100 Arc Triage requests per month",
      "Unlimited members and feedback",
      "Confirmations, receipts and member updates by email",
    ],
  },
  {
    key: "pro",
    description: "For a launch that outgrew its list.",
    features: [
      "5 waitlists and 1 community",
      "Boards for private cohorts and conversations",
      "API and MCP access",
      "500 Arc Triage requests per month",
      "Members can post, vote and comment",
      "Member analytics with CSV export",
      "Everything in Free",
    ],
  },
  {
    key: "team",
    description: "For teams running a programme.",
    features: [
      "Unlimited waitlists",
      "Custom domain",
      "No Rocko branding",
      "API and MCP access",
      "1,500 Arc Triage requests per month",
      "Everything in Basic",
    ],
  },
];

export function PricingSection() {
  const { signupHref } = useAuthLinks();
  const { data: user } = useUser();
  const { activeProjectId } = useProject();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Billing is per workspace: signed-in visitors subscribe the active project.
  const { data: planInfo } = usePlan(activeProjectId);
  const currentPlan: CurrentPlan = planInfo?.plan ?? "free";

  const checkoutMutation = useMutation({
    mutationFn: async ({ plan }: { plan: PlanTier }) => {
      if (!activeProjectId) throw new Error("Create a workspace first, then choose a plan for it.");
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ projectId: activeProjectId, plan }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Failed to create checkout session" }));
        throw new Error(err.message ?? "Failed to create checkout session");
      }
      return res.json() as Promise<{ url?: string; switched?: boolean; plan?: string; message?: string }>;
    },
    onSuccess: (data) => {
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      if (data.switched) {
        toast({
          title: "Plan updated",
          description: data.message ?? `You're now on the ${data.plan ?? "new"} plan. Billing has been adjusted.`,
          variant: "success",
        });
        if (activeProjectId) {
          queryClient.invalidateQueries({ queryKey: [`/api/projects/${activeProjectId}/plan`] });
        }
      }
    },
    onError: (err) => {
      toast({
        title: "Subscription checkout unavailable",
        description: (err as Error).message,
        variant: "destructive",
      });
    },
  });

  /* Feature lists are explicit per tier (see TIERS above). */

  return (
    <section id="pricing" className="py-6 md:py-8">
      <div className="grid gap-4 md:grid-cols-3">
        {TIERS.map(({ key, description, features, note }) => {
          const limits = PLAN_LIMITS[key];
          return (
            <div
              key={key}
              className="flex flex-col gap-4 rounded-[10px] bg-[hsl(var(--auth-panel-bg))] px-5 pb-5 pt-4 md:px-6 md:pb-6 md:pt-5"
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-medium tracking-[-0.01em]">{limits.label}</h3>
                </div>
                <p className="text-sm leading-5 text-muted-foreground">{description}</p>
              </div>

              <div className="mt-1">
                <div className="h-px w-full rounded-full bg-[hsl(var(--stone-hover))]" />
                <div className="my-4 flex items-baseline gap-1.5">
                  <span className="text-[34px] font-semibold tracking-tight leading-none">${limits.prices.monthly}</span>
                  <span className="text-base font-normal text-muted-foreground">/mo</span>
                </div>
                <div className="h-px w-full rounded-full bg-[hsl(var(--stone-hover))]" />
              </div>

              <div className="flex flex-1 flex-col">
                <p className="mb-3 text-sm font-medium text-foreground">What's included</p>
                <div className="flex-1 rounded-[8px] bg-[hsl(var(--card-fill))] p-4">
                  <ul className="space-y-2.5">
                    {features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5 text-sm leading-6 text-muted-foreground">
                        <span className="mt-[4px] grid h-4 w-4 shrink-0 place-items-center rounded-full bg-surface-hover text-foreground">
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={3.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="h-2.5 w-2.5"
                          >
                            <path d="M5 13l4 4L19 7" />
                          </svg>
                        </span>
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                  {note && (
                    <p className="mt-3 border-t border-[hsl(var(--surface-hover))] pt-3 text-[13px] leading-5 text-muted-foreground/80">
                      {note}
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-1 md:mt-2">
                {key === "free" ? (
                  user ? (
                    <>
                      {key === currentPlan ? (
                        <Button design="secondary" className="w-full rounded-[8px] bg-[hsl(var(--stone-medium))] text-fg-muted" disabled data-testid={`button-pricing-${key}`}>
                          Current plan
                        </Button>
                      ) : (
                        <Link href="/workspaces/configure/billing" className="block">
                          <Button design="secondary" className="w-full rounded-[8px] text-foreground" data-testid={`button-pricing-${key}`}>
                            Get Started
                          </Button>
                        </Link>
                      )}
                    </>
                  ) : (
                    <AuthButton href={signupHref} design="secondary" wrapperClassName="w-full" className="w-full rounded-[8px] text-foreground" data-testid={`button-pricing-${key}`}>
                      Get Started
                    </AuthButton>
                  )
                ) : user ? (
                  <Button
                    design={key === currentPlan ? "secondary" : "primary"}
                    className={`w-full rounded-[8px] ${key === currentPlan ? "bg-[hsl(var(--stone-medium))] text-fg-muted" : ""}`}
                    onClick={() => checkoutMutation.mutate({ plan: key })}
                    disabled={key === currentPlan || checkoutMutation.isPending}
                    data-testid={`button-pricing-${key}`}
                  >
                    {key === currentPlan ? "Current plan" : "Subscribe"}
                  </Button>
                ) : (
                  <AuthButton
                    href={signupHref}
                    design="primary"
                    wrapperClassName="w-full"
                    className="w-full rounded-[8px]"
                    data-testid={`button-pricing-${key}`}
                  >
                    Subscribe
                  </AuthButton>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <a
        href="https://stripe.com/gb/climate"
        target="_blank"
        rel="noopener noreferrer"
        className="mt-4 flex items-center justify-center gap-2.5 rounded-[10px] bg-[hsl(var(--auth-panel-bg))] px-5 py-4 text-center text-sm leading-6 text-muted-foreground transition-colors hover:text-foreground md:px-6"
      >
        <img
          src="/stripe-climate.svg"
          alt=""
          aria-hidden="true"
          className="h-5 w-5 shrink-0"
        />
        <span>
          1.5% of your subscription goes towards removing carbon from the atmosphere through{" "}
          <span className="font-medium text-foreground underline underline-offset-2">Stripe Climate</span>.
        </span>
      </a>
    </section>
  );
}