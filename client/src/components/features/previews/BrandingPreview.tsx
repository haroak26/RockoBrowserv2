import { useMemo, useState } from "react";
import { Check, Globe } from "lucide-react";
import { Button } from "@/components/button";
import { SettingsColorRow, SettingsRow, SettingsSection } from "@/components/settings-ui";
import { WaitlistRenderer } from "@/components/waitlist/Renderer";
import { MOCK_WAITLIST_COUNT, mockWaitlistConfig } from "@/lib/waitlist-mock";
import { FittedScreen } from "../Frame";

/**
 * Branding, shown as the real product: the actual Round-template waitlist page
 * beside the exact settings controls the editor uses. The accent control drives
 * the page live, so the preview always tells the truth.
 */
export default function BrandingPreview() {
  const [accent, setAccent] = useState("#2E933C");

  const config = useMemo(() => {
    const next = mockWaitlistConfig("round");
    next.sections = [];
    next.brand = {
      ...next.brand,
      accent,
      button: null,
      background: null,
      theme: "light",
      radius: "round",
    };
    return next;
  }, [accent]);

  return (
    <FittedScreen designWidth={1000}>
      <div className="h-full w-full overflow-hidden bg-page px-8 py-7">
        <div className="mx-auto grid h-full max-w-[900px] grid-cols-[292px_minmax(0,1fr)] gap-8">
          {/* Controls, the real settings primitives, wired to the page */}
          <div className="flex min-h-0 flex-col">
            <SettingsSection title="Brand">
              <SettingsRow label="Logo" description="Shown on your signup page">
                <span
                  className="grid h-8 w-8 place-items-center rounded-[9px] text-[12px] font-bold text-white"
                  style={{ background: accent }}
                >
                  N
                </span>
                <Button design="secondary" size="sm">
                  Upload
                </Button>
              </SettingsRow>
              <SettingsColorRow
                label="Accent"
                description="Buttons, links and highlights"
                value={accent}
                onChange={setAccent}
              />
            </SettingsSection>

            <SettingsSection title="Custom domain" className="mt-6">
              <div className="py-[10px]">
                <p className="text-[13.5px] font-medium leading-tight text-fg-strong">Domain</p>
                <p className="mt-0.5 text-[12px] font-[450] leading-tight text-fg-warm">
                  Serve your page from your own domain
                </p>
                <span className="mt-2.5 inline-flex max-w-full items-center gap-2 rounded-[8px] border border-border bg-background px-2.5 py-1.5">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
                  <span className="min-w-0 truncate text-[12px] font-medium text-foreground">
                    join.northwind.dev
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold text-emerald-600">
                    <Check className="h-3 w-3" /> Connected
                  </span>
                </span>
              </div>
            </SettingsSection>
          </div>

          {/* Result, the actual waitlist page, live */}
          <div className="h-full min-h-0 overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-background">
            <WaitlistRenderer
              config={config}
              slug="feature-branding"
              count={MOCK_WAITLIST_COUNT}
              preview
            />
          </div>
        </div>
      </div>
    </FittedScreen>
  );
}
