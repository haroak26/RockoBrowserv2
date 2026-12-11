import { Check } from "lucide-react";
import { Button } from "@/components/button";
import { TemplateThumb } from "@/components/waitlist/TemplateThumb";
import { cn } from "@/lib/utils";
import {
  contrastTextFor,
  WAITLIST_PICKABLE_TEMPLATES,
  WAITLIST_TEMPLATE_META,
  type WaitlistTemplate,
} from "@shared/waitlist";

type Props = {
  workspaceName: string;
  brandColor: string;
  template: WaitlistTemplate;
  onTemplateChange: (value: WaitlistTemplate) => void;
  onSubmit: () => void;
  onSkip: () => void;
  isLoading: boolean;
};

function Preview({ template, name, brandColor }: { template: WaitlistTemplate; name: string; brandColor: string }) {
  const title = name.trim() || "Your product";

  if (template === "studio") {
    const onColor = contrastTextFor(brandColor);
    const muted = onColor === "#ffffff" ? "rgba(255,255,255,0.72)" : "rgba(17,17,17,0.62)";
    const line = onColor === "#ffffff" ? "rgba(255,255,255,0.24)" : "rgba(17,17,17,0.16)";
    return (
      <div
        className="overflow-hidden rounded-xl border border-border px-5 py-5"
        style={{ background: brandColor, color: onColor }}
      >
        <p className="text-[12px] font-medium">{title}</p>
        <p className="mt-5 max-w-[270px] text-[21px] font-semibold leading-[1.12] tracking-[-0.6px]">
          {title} is almost ready.
        </p>
        <p className="mt-2 max-w-[250px] text-[11px] leading-relaxed" style={{ color: muted }}>
          Join the waitlist and be the first to try it.
        </p>
        <p className="mt-5 text-[10px]" style={{ color: muted }}>
          Full name
        </p>
        <p className="mt-1 border-b pb-2 text-[12px]" style={{ color: muted, borderColor: line }}>
          Your name
        </p>
        <span
          className="mt-4 inline-flex h-8 w-full items-center justify-center rounded-full text-[11px] font-medium"
          style={{ background: onColor, color: brandColor }}
        >
          Continue
        </span>
      </div>
    );
  }

  if (template === "launch") {
    return (
      <div className="overflow-hidden rounded-xl border border-border bg-white">
        <div className="grid gap-0 sm:grid-cols-[1.1fr_1fr]">
          <div className="space-y-3 p-6" style={{ backgroundColor: `${brandColor}0f` }}>
            <span
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[13px] font-bold text-white"
              style={{ backgroundColor: brandColor }}
            >
              {title.charAt(0).toUpperCase()}
            </span>
            <p className="text-[20px] font-semibold leading-tight tracking-[-0.4px] text-foreground">
              {title} is almost ready.
            </p>
            <p className="text-[12px] leading-relaxed text-fg-muted">
              Join the waitlist and be the first to try it.
            </p>
          </div>
          <div className="space-y-2 border-t border-border p-6 sm:border-l sm:border-t-0">
            <div className="h-9 rounded-md border border-border bg-white px-3 py-2 text-[12px] text-fg-faint">
              you@example.com
            </div>
            <div
              className="flex h-9 items-center justify-center rounded-md text-[12px] font-medium text-white"
              style={{ backgroundColor: brandColor }}
            >
              Join the waitlist
            </div>
            <p className="text-center text-[10px] text-fg-faint">No spam. Unsubscribe anytime.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-white px-6 py-8 text-center">
      <span
        className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-full text-[14px] font-bold text-white"
        style={{ backgroundColor: brandColor }}
      >
        {title.charAt(0).toUpperCase()}
      </span>
      <p className="mt-4 text-[22px] font-semibold leading-tight tracking-[-0.5px] text-foreground">
        {title}
      </p>
      <p className="mx-auto mt-2 max-w-[260px] text-[12px] leading-relaxed text-fg-muted">
        Get early access and a say in what we build next.
      </p>
      <div className="mx-auto mt-5 flex max-w-[300px] gap-2">
        <div className="h-9 flex-1 rounded-md border border-border bg-white px-3 py-2 text-left text-[12px] text-fg-faint">
          you@example.com
        </div>
        <div
          className="flex h-9 items-center justify-center rounded-md px-4 text-[12px] font-medium text-white"
          style={{ backgroundColor: brandColor }}
        >
          Join
        </div>
      </div>
    </div>
  );
}

export function WaitlistStep({
  workspaceName,
  brandColor,
  template,
  onTemplateChange,
  onSubmit,
  onSkip,
  isLoading,
}: Props) {
  return (
    <div className="space-y-5">
      {/* Same list treatment as the in-app editor's design panel. */}
      <div className="divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
        {WAITLIST_PICKABLE_TEMPLATES.map((option) => {
          const meta = WAITLIST_TEMPLATE_META[option];
          const selected = template === option;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={selected}
              onClick={() => onTemplateChange(option)}
              className={cn(
                "flex w-full items-center gap-3 py-3 pr-1 text-left transition-colors",
                selected ? "text-foreground" : "hover:bg-surface-hover/40",
              )}
            >
              <TemplateThumb
                template={option}
                accent={brandColor}
                className="h-[54px] w-[84px] shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium leading-tight text-fg-strong">
                  {meta.label}
                </span>
                <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-warm">
                  {meta.blurb}
                </span>
              </span>
              <span
                className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                  selected
                    ? "border-brand bg-brand text-brand-foreground"
                    : "border-border-strong",
                )}
              >
                {selected ? <Check size={10} strokeWidth={3} /> : null}
              </span>
            </button>
          );
        })}
      </div>

      <div>
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-faint">
          Preview
        </p>
        <Preview template={template} name={workspaceName} brandColor={brandColor} />
      </div>

      <div className="space-y-2">
        <Button
          design="primary"
          size="sm"
          onClick={onSubmit}
          isLoading={isLoading}
          className="w-full"
        >
          Create my waitlist
        </Button>
        <button
          type="button"
          onClick={onSkip}
          disabled={isLoading}
          className="mx-auto block text-[12px] font-medium text-fg-muted underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:pointer-events-none disabled:opacity-50"
        >
          Skip for now
        </button>
      </div>
      <p className="text-center text-[11px] leading-relaxed text-fg-faint">
        You can change the design, copy and form after publishing.
      </p>
    </div>
  );
}
