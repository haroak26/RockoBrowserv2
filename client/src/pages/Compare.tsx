import { Link } from "wouter";
import { ArrowUpRight, Check, Minus } from "lucide-react";
import { Layout } from "@/components/Layout";
import { Reveal } from "@/components/Reveal";
import { Button } from "@/components/button";
import { ComparisonCard } from "@/components/comparison-card";
import { LaunchCta } from "@/pages/Landing";
import { useAuthLinks } from "@/hooks/use-auth-enabled";
import { useUser } from "@/hooks/use-user";
import {
  COMPARISONS,
  COMPARISON_CHECKED,
  COMPARISON_OVERVIEW,
} from "@shared/comparisons";
import { cn } from "@/lib/utils";

function Eyebrow() {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-[hsl(var(--stone))] py-0.5 pl-0.5 pr-2.5 text-[11.5px] font-medium text-foreground">
      <span className="rounded-full bg-[hsl(var(--card-fill))] px-1.5 py-1 text-[10px] font-semibold text-brand">
        Comparisons
      </span>
      <span>Checked {COMPARISON_CHECKED}</span>
    </span>
  );
}

function OverviewTable() {
  return (
    <div className="mt-6 overflow-x-auto">
      <table className="w-full min-w-[820px] border-separate border-spacing-0">
        <thead>
          <tr>
            {["Tool", "Best for", "Free plan", "Starts at", "Waitlist"].map((label, index) => (
              <th
                key={label}
                className={cn(
                  "border-b border-[hsl(var(--card-divider))] py-3 text-left text-[11.5px] font-medium text-fg-faint",
                  index === 0 ? "pr-6" : "px-4",
                  index === 1 && "w-[34%]",
                )}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COMPARISON_OVERVIEW.map((row) => (
            <tr key={row.tool} className="align-top">
              <td className="border-b border-[hsl(var(--card-divider))] py-4 pr-6 text-[13.5px] font-medium text-foreground">
                {row.to ? (
                  <Link
                    href={row.to}
                    className="inline-flex items-center gap-1.5 underline decoration-[hsl(var(--stone-border))] underline-offset-4 transition-colors hover:decoration-foreground"
                  >
                    {row.tool}
                    <ArrowUpRight className="h-3 w-3 text-fg-faint" />
                  </Link>
                ) : (
                  row.tool
                )}
              </td>
              <td className="border-b border-[hsl(var(--card-divider))] px-4 py-4 text-[12.5px] leading-[1.6] text-fg-muted">
                {row.bestFor}
              </td>
              <td className="border-b border-[hsl(var(--card-divider))] px-4 py-4 text-[12.5px] leading-[1.6] text-fg-muted">
                {row.freePlan}
              </td>
              <td className="border-b border-[hsl(var(--card-divider))] px-4 py-4 text-[12.5px] leading-[1.6] text-fg-muted">
                {row.entryPrice}
              </td>
              <td className="border-b border-[hsl(var(--card-divider))] px-4 py-4 text-[12.5px] text-fg-muted">
                {row.waitlist === "Yes" ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-brand">
                    <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                    Yes
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-fg-faint">
                    <Minus className="h-3.5 w-3.5" />
                    No
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Compare() {
  const { signupHref } = useAuthLinks();
  const { data: user } = useUser();
  const ctaHref = user ? "/workspaces/home" : signupHref;
  const ctaLabel = user ? "My account" : "Start free";

  return (
    <Layout fullWidth contentWidth="max-w-6xl" headerDividerAfterId="compare-divider">
      <div className="landing-grid" />

      <section className="relative w-full pt-12 md:pt-16">
        <div className="relative mx-auto w-full max-w-6xl px-6 md:px-10">
          <Reveal>
            <Eyebrow />
          </Reveal>

          <Reveal delay={0.05}>
            <h1 className="mt-5 max-w-[780px] text-balance font-sans text-[30px] font-medium leading-[1.12] tracking-[-0.025em] text-foreground sm:text-[36px] md:text-[44px]">
              Four comparisons. No sales deck.
            </h1>
          </Reveal>

          <Reveal delay={0.1}>
            <p className="mt-4 max-w-[590px] text-pretty text-[14.5px] font-normal leading-[1.7] text-fg-muted md:text-[15.5px]">
              Upvoty, Canny, Featurebase and UserVoice, reviewed against the thing that matters:
              whether the tool gets you from zero users to shipped feedback. Where they win, we say
              so.
            </p>
          </Reveal>

          <Reveal delay={0.15}>
            <div className="mt-7 flex flex-wrap items-center gap-2.5">
              <Link href={ctaHref}>
                <Button design="pill" size="md">
                  {ctaLabel}
                </Button>
              </Link>
              <Link href="/pricing">
                <Button design="pill-secondary" size="md">
                  See pricing
                </Button>
              </Link>
            </div>
          </Reveal>
        </div>
      </section>

      <div
        id="compare-divider"
        className="mt-12 w-full border-t border-[hsl(var(--card-divider))] md:mt-16"
      />

      <div className="mx-auto w-full max-w-6xl border-x border-[hsl(var(--card-divider))]">
        <section className="px-6 py-14 md:px-10 md:py-20">
          <Reveal>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-[620px]">
                <h2 className="text-balance font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px] md:text-[28px]">
                  Pick the comparison you need.
                </h2>
              </div>
              <p className="max-w-[300px] text-[12.5px] leading-[1.65] text-fg-faint">
                Competitor pricing and features checked in {COMPARISON_CHECKED}. Always confirm
                the current details with the vendor.
              </p>
            </div>
          </Reveal>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {COMPARISONS.map((comparison, index) => (
              <Reveal key={comparison.slug} delay={0.05 + index * 0.04}>
                <ComparisonCard comparison={comparison} index={index} />
              </Reveal>
            ))}
          </div>
        </section>

        <section className="border-t border-[hsl(var(--card-divider))] px-6 py-14 md:px-10 md:py-20">
          <Reveal>
            <div className="flex gap-4">
              <span aria-hidden="true" className="mt-1 h-7 w-[2px] shrink-0 rounded-full bg-brand" />
              <div className="max-w-[600px]">
                <h2 className="text-balance font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px] md:text-[28px]">
                  The whole market on one page.
                </h2>
                <p className="mt-2 text-[14px] font-normal leading-[1.65] text-fg-muted md:text-[15px]">
                  The short version of every comparison. Prices are the published entry points,
                  not the quote you get after a call.
                </p>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.05}>
            <OverviewTable />
          </Reveal>

          <Reveal delay={0.1}>
            <div className="mt-6 border-y border-[hsl(var(--card-divider))] py-4">
              <p className="max-w-[760px] text-[12.5px] leading-[1.7] text-fg-faint">
                We only compare tools we have looked at closely. Pricing and plan features change;
                the figures here were checked in {COMPARISON_CHECKED} from each vendor's public
                pricing page. If something is out of date, tell us and we will fix it.
              </p>
            </div>
          </Reveal>
        </section>

        <LaunchCta />
      </div>

      <div aria-hidden="true" className="relative h-px w-full">
        <span
          className="absolute left-0 top-0 h-px bg-[hsl(var(--card-divider))]"
          style={{ right: "calc(50% + 36rem)" }}
        />
        <span
          className="absolute right-0 top-0 h-px bg-[hsl(var(--card-divider))]"
          style={{ left: "calc(50% + 36rem)" }}
        />
      </div>
    </Layout>
  );
}
