import { useParams } from "wouter";
import { Check } from "lucide-react";
import { Layout } from "@/components/Layout";
import { Reveal } from "@/components/Reveal";
import { ComparisonCard } from "@/components/comparison-card";
import { LaunchCta } from "@/pages/Landing";
import NotFound from "@/pages/not-found";
import {
  COMPARISONS,
  COMPARISON_CHECKED,
  comparisonFor,
  type Comparison,
} from "@shared/comparisons";
import { cn } from "@/lib/utils";

function ShortVersion({ comparison }: { comparison: Comparison }) {
  const cards = [
    {
      label: "Rocko in one line",
      body: comparison.shortVersion.waitimo,
    },
    {
      label: `${comparison.competitor} in one line`,
      body: comparison.shortVersion.them,
    },
    {
      label: `Pick ${comparison.competitor} if`,
      body: comparison.shortVersion.pickThem,
    },
  ];

  return (
    <div className="grid border-y border-[hsl(var(--card-divider))] md:grid-cols-3">
      {cards.map((card, index) => (
        <div
          key={card.label}
          className={cn(
            "py-5 md:px-6 md:py-6",
            index === 0 && "md:pl-0",
            index > 0 &&
              "border-t border-[hsl(var(--card-divider))] md:border-l md:border-t-0",
            index === cards.length - 1 && "md:pr-0",
          )}
        >
          <p className="text-[13px] font-medium leading-[1.4] text-foreground">
            {card.label}
          </p>
          <p className="mt-2 text-[14.5px] leading-[1.65] text-fg-muted">{card.body}</p>
        </div>
      ))}
    </div>
  );
}

function ComparisonTable({ comparison }: { comparison: Comparison }) {
  return (
    <div className="mt-6 overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-0">
        <thead>
          <tr>
            <th className="w-[34%] border-b border-[hsl(var(--card-divider))] py-3 pr-6 text-left text-[11.5px] font-medium text-fg-faint">
              Feature
            </th>
            <th className="w-[33%] px-4 py-3 text-left align-bottom">
              <span className="block text-[13px] font-medium text-foreground">Rocko</span>
              <span className="mt-0.5 block text-[11.5px] font-normal text-fg-faint">
                Free to start
              </span>
            </th>
            <th className="w-[33%] border-b border-[hsl(var(--card-divider))] px-4 py-3 text-left align-bottom">
              <span className="block text-[13px] font-medium text-foreground">
                {comparison.competitor}
              </span>
              <span className="mt-0.5 block text-[11.5px] font-normal text-fg-faint">
                Checked {COMPARISON_CHECKED}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {comparison.rows.map((row, index) => (
            <tr key={row.label}>
              <td
                className={cn(
                  "py-3.5 pr-6 text-[12.5px] font-medium text-foreground",
                  index === comparison.rows.length - 1
                    ? "border-t border-[hsl(var(--card-divider))]"
                    : "border-b border-[hsl(var(--card-divider))]",
                )}
              >
                {row.label}
              </td>
              <td className="border-x border-[hsl(var(--card-divider))] bg-[hsl(var(--stone-large))] px-4 py-3.5 text-[12.5px] leading-[1.55] text-foreground">
                <span className="inline-flex items-start gap-1.5">
                  <Check className="mt-0.5 h-3 w-3 shrink-0 text-brand" strokeWidth={2.5} />
                  {row.waitimo}
                </span>
              </td>
              <td
                className={cn(
                  "px-4 py-3.5 text-[12.5px] leading-[1.55] text-fg-muted",
                  index === comparison.rows.length - 1
                    ? "border-t border-[hsl(var(--card-divider))]"
                    : "border-b border-[hsl(var(--card-divider))]",
                )}
              >
                {row.competitor}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MoreComparisons({ current }: { current: Comparison }) {
  const others = COMPARISONS.filter((comparison) => comparison.slug !== current.slug).slice(0, 3);

  return (
    <div className="grid gap-4 md:grid-cols-3">
      {others.map((comparison) => (
        <ComparisonCard
          key={comparison.slug}
          comparison={comparison}
          index={COMPARISONS.findIndex((item) => item.slug === comparison.slug)}
        />
      ))}
    </div>
  );
}

export default function CompareArticle() {
  const { slug } = useParams<{ slug: string }>();
  const comparison = slug ? comparisonFor(slug) : undefined;

  if (!comparison) return <NotFound />;

  return (
    <Layout fullWidth contentWidth="max-w-6xl">
      <div className="landing-grid" />

      <section className="relative w-full pt-12 md:pt-16">
        <div className="relative mx-auto w-full max-w-6xl px-6 md:px-10">
          <Reveal>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-brand/10 px-2.5 py-1 text-[10.5px] font-semibold text-brand">
                Comparison
              </span>
              <span className="text-[11.5px] font-medium text-fg-faint">
                {comparison.eyebrow}
              </span>
              <span className="text-[11.5px] text-fg-faint">/</span>
              <span className="text-[11.5px] font-medium text-fg-faint">
                {comparison.published}
              </span>
            </div>
          </Reveal>

          <Reveal delay={0.05}>
            <h1 className="mt-5 max-w-[900px] text-balance font-sans text-[30px] font-medium leading-[1.1] tracking-[-0.025em] text-foreground sm:text-[38px] md:text-[46px]">
              {comparison.title}
            </h1>
          </Reveal>

          <Reveal delay={0.1}>
            <p className="mt-5 max-w-[640px] text-pretty text-[15px] font-normal leading-[1.7] text-fg-muted md:text-[16px]">
              {comparison.deck}
            </p>
          </Reveal>
        </div>
      </section>

      <div className="mt-10 w-full border-t border-[hsl(var(--card-divider))] md:mt-12" />

      <div className="mx-auto w-full max-w-6xl border-x border-[hsl(var(--card-divider))]">
        <section className="px-6 py-8 md:px-10 md:py-10">
          <Reveal>
            <ShortVersion comparison={comparison} />
          </Reveal>
        </section>

        <section className="border-t border-[hsl(var(--card-divider))] px-6 py-12 md:px-10 md:py-16">
          <div className="mx-auto max-w-[760px]">
            <div className="space-y-5">
              {comparison.intro.map((paragraph, index) => (
                <Reveal key={paragraph} delay={index * 0.04}>
                  <p
                    className={cn(
                      "text-[15.5px] leading-[1.8] text-fg-muted md:text-[16px]",
                      index === 0 &&
                        "text-[17px] leading-[1.7] text-foreground md:text-[18px]",
                    )}
                  >
                    {paragraph}
                  </p>
                </Reveal>
              ))}
            </div>

            {comparison.sections.map((section) => (
              <Reveal key={section.heading}>
                <div className="mt-12 border-t border-[hsl(var(--card-divider))] pt-8 md:mt-14">
                  <h2 className="text-balance font-sans text-[22px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground md:text-[26px]">
                    {section.heading}
                  </h2>

                  <div className="mt-4 space-y-4">
                    {section.paragraphs.map((paragraph) => (
                      <p
                        key={paragraph}
                        className="text-[15px] leading-[1.8] text-fg-muted md:text-[15.5px]"
                      >
                        {paragraph}
                      </p>
                    ))}
                  </div>

                  {section.points ? (
                    <ul className="mt-5 border-y border-[hsl(var(--card-divider))]">
                      {section.points.map((point, index) => (
                        <li
                          key={point}
                          className={cn(
                            "flex items-center gap-2.5 py-2.5 text-[13px] leading-[1.6] text-foreground",
                            index > 0 && "border-t border-[hsl(var(--card-divider))]",
                          )}
                        >
                          <Check className="h-3.5 w-3.5 shrink-0 text-brand" strokeWidth={2.5} />
                          {point}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {section.quote ? (
                    <blockquote className="mt-6 border-l-2 border-brand pl-4">
                      <p className="text-[16px] font-medium leading-[1.55] tracking-[-0.01em] text-foreground">
                        {section.quote}
                      </p>
                    </blockquote>
                  ) : null}
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        <section className="border-t border-[hsl(var(--card-divider))] px-6 py-14 md:px-10 md:py-16">
          <Reveal>
            <div className="flex gap-4">
              <span aria-hidden="true" className="mt-1 h-7 w-[2px] shrink-0 rounded-full bg-brand" />
              <div className="max-w-[600px]">
                <h2 className="text-balance font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px] md:text-[28px]">
                  Rocko vs {comparison.competitor}, side by side.
                </h2>
                <p className="mt-2 text-[14px] font-normal leading-[1.65] text-fg-muted md:text-[15px]">
                  The rows that matter when you are choosing where the first members and the first
                  feedback should live.
                </p>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.05}>
            <ComparisonTable comparison={comparison} />
          </Reveal>

          <Reveal delay={0.1}>
            <p className="mt-5 max-w-[760px] text-[11.5px] leading-[1.7] text-fg-faint">
              Competitor pricing and plan details checked in {COMPARISON_CHECKED}. Plans change;
              confirm the current figures on {comparison.competitor}'s pricing page before you buy.
            </p>
          </Reveal>
        </section>

        <section className="border-t border-[hsl(var(--card-divider))] px-6 py-14 md:px-10 md:py-16">
          <Reveal>
            <div className="overflow-hidden rounded-[14px] bg-[hsl(var(--auth-panel-bg))] p-6 md:p-9">
              <h2 className="max-w-[620px] text-balance font-sans text-[24px] font-medium leading-[1.2] tracking-[-0.02em] text-foreground md:text-[30px]">
                {comparison.bestFor}
              </h2>
              <div className="mt-4 max-w-[620px] space-y-3">
                {comparison.verdict.map((paragraph) => (
                  <p key={paragraph} className="text-[14px] leading-[1.7] text-fg-muted md:text-[14.5px]">
                    {paragraph}
                  </p>
                ))}
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.05}>
            <p className="mx-auto mt-8 max-w-[1000px] text-balance text-center text-[12.5px] leading-[1.7] text-fg-faint">
              Disclosure: this is Rocko's comparison page, so read it with the appropriate salt.
              It is designed to show where {comparison.competitor} is missing a feature and why
              Rocko looks like the stronger option in our eyes. Your view may differ. If a fact
              here is wrong, tell us and we will correct it.
            </p>
          </Reveal>
        </section>

        <section className="border-t border-[hsl(var(--card-divider))] px-6 py-14 md:px-10 md:py-16">
          <Reveal>
            <h2 className="text-balance font-sans text-[22px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground md:text-[26px]">
              Keep comparing.
            </h2>
          </Reveal>
          <Reveal delay={0.05}>
            <div className="mt-5">
              <MoreComparisons current={comparison} />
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
