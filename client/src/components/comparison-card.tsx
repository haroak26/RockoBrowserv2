import { Link } from "wouter";
import { BlockWave } from "@/components/block-wave";
import type { Comparison } from "@shared/comparisons";

const CARD_WAVES = ["changelog", "list", "board", "referrals"] as const;

/** Opaque pastel version of a brand colour, for the logo badge behind the mark. */
function lightTint(hex: string, amount = 0.85): string {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  const mix = (channel: number) => Math.round(channel + (255 - channel) * amount);
  return `rgb(${mix((value >> 16) & 255)} ${mix((value >> 8) & 255)} ${mix(value & 255)})`;
}

/**
 * Comparison cards follow the landing page's announcement card exactly:
 * a soft stone panel, an inset wave visual, and quiet type. The competitor
 * mark sits in a centred circular badge, tinted with that product's colour.
 */
export function ComparisonCard({
  comparison,
  index,
}: {
  comparison: Comparison;
  index: number;
}) {
  return (
    <Link
      href={`/compare/${comparison.slug}`}
      className="group flex h-full flex-col overflow-hidden rounded-[16px] bg-[hsl(var(--auth-panel-bg))] no-underline transition-opacity hover:opacity-90"
    >
      <div className="p-2">
        <div className="relative h-[144px] overflow-hidden rounded-[8px] bg-[hsl(var(--card-fill))]">
          <BlockWave
            preset={CARD_WAVES[index % CARD_WAVES.length]}
            rows={3}
            offset={-18}
            bottomInset={10}
          />
          <span className="absolute inset-0 flex items-center justify-center">
            <span
              className="flex h-14 w-14 items-center justify-center rounded-full"
              style={{ backgroundColor: lightTint(comparison.accent) }}
            >
              <img
                src={comparison.logo}
                alt={`${comparison.competitor} logo`}
                className="h-7 w-7 object-contain"
              />
            </span>
          </span>
        </div>
      </div>
      <div className="flex flex-1 flex-col px-5 pb-5 pt-3 md:px-6 md:pb-6 md:pt-4">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-muted">
          <span className="h-1.5 w-1.5 rounded-[2px] bg-brand" />
          {comparison.competitor} Comparison
        </span>
        <h3 className="mt-3 text-[15.5px] font-medium leading-snug tracking-[-0.01em] text-foreground">
          {comparison.title}
        </h3>
        <p className="mt-1.5 text-[13px] leading-[1.6] text-fg-muted">{comparison.deck}</p>
      </div>
    </Link>
  );
}
