import { SettingsSection, SettingsSwitchRow } from "@/components/settings-ui";
import type { WaitlistFlowPage } from "@shared/waitlist";
import { LabeledInput, LabeledTextarea } from "./controls";

/**
 * Per-page copy for a multi-page waitlist flow. The selected page owns its
 * eyebrow, title, description, image, button label and small print; the global
 * content is only used when a page leaves copy empty.
 */
export function PageContentPanel({
  page,
  isLast,
  fallbackCta,
  onChange,
}: {
  page: WaitlistFlowPage;
  isLast: boolean;
  fallbackCta: string;
  onChange: (patch: Partial<WaitlistFlowPage>) => void;
}) {
  return (
    <>
      <SettingsSection cardless title="Page copy">
        <div className="py-[14px]">
          <LabeledInput
            label="Eyebrow"
            hint="Optional small line above the title."
            size="sm"
            maxLength={60}
            placeholder="Private beta"
            value={page.eyebrow}
            onChange={(event) => onChange({ eyebrow: event.target.value })}
          />
        </div>
        <div className="py-[14px]">
          <LabeledInput
            label="Title"
            maxLength={140}
            placeholder={isLast ? "Join the list" : "One quick question"}
            value={page.title}
            onChange={(event) => onChange({ title: event.target.value })}
          />
        </div>
        <div className="py-[14px]">
          <LabeledTextarea
            label="Description"
            hint="One or two sentences for this page."
            rows={3}
            maxLength={400}
            placeholder="Optional context for this page."
            value={page.body}
            onChange={(event) => onChange({ body: event.target.value })}
          />
        </div>
        <div className="py-[14px]">
          <LabeledInput
            label="Image URL"
            size="sm"
            maxLength={400}
            placeholder="https://…"
            value={page.imageUrl ?? ""}
            onChange={(event) => onChange({ imageUrl: event.target.value })}
          />
        </div>
        <div className="py-[14px]">
          <LabeledInput
            label="Button label"
            size="sm"
            maxLength={40}
            placeholder={isLast ? fallbackCta || "Join the waitlist" : "Next"}
            value={page.ctaLabel ?? ""}
            onChange={(event) => onChange({ ctaLabel: event.target.value })}
          />
        </div>
        <div className="py-[14px]">
          <LabeledInput
            label="Small print"
            hint="Shown under the buttons on this page."
            size="sm"
            maxLength={200}
            placeholder="No spam. One email when your invite is ready."
            value={page.note ?? ""}
            onChange={(event) => onChange({ note: event.target.value })}
          />
        </div>
        {!isLast && (
          <SettingsSwitchRow
            label="Allow skipping"
            description="Visitors can move past this page without answering."
            checked={Boolean(page.optional)}
            onCheckedChange={(checked) => onChange({ optional: checked })}
          />
        )}
      </SettingsSection>
    </>
  );
}
