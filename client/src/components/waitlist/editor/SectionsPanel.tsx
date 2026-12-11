import { useState } from "react";
import {
  AlignLeft,
  BarChart3,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Image,
  ListChecks,
  ListOrdered,
  Megaphone,
  MessageSquareQuote,
  PanelBottom,
  Plus,
  Quote,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Button, IconButton } from "@/components/button";
import { SettingsSection } from "@/components/settings-ui";
import { FieldLabel, LabeledInput, LabeledTextarea, PanelEmpty } from "./controls";
import { SectionThumb } from "./SectionThumb";
import { cn } from "@/lib/utils";
import {
  WAITLIST_MAX_SECTION_ITEMS,
  WAITLIST_MAX_SECTIONS,
  WAITLIST_SECTION_META,
  WAITLIST_SECTION_TYPES,
  WAITLIST_SPLIT_SECTION_ID,
  defaultWaitlistSection,
  type WaitlistConfig,
  type WaitlistSection,
  type WaitlistSectionType,
} from "@shared/waitlist";

const MAX_SECTIONS = WAITLIST_MAX_SECTIONS;

const SECTION_ICONS: Record<WaitlistSectionType, LucideIcon> = {
  text: AlignLeft,
  features: ListChecks,
  steps: ListOrdered,
  faq: HelpCircle,
  quote: Quote,
  stats: BarChart3,
  testimonials: MessageSquareQuote,
  image: Image,
  cta: Megaphone,
  footer: PanelBottom,
};

const ITEM_COPY: Record<
  string,
  {
    heading: string;
    noun: string;
    titleLabel: string;
    titlePlaceholder: string;
    bodyLabel: string;
    bodyPlaceholder: string;
    roleLabel?: string;
    rolePlaceholder?: string;
  }
> = {
  features: {
    heading: "Items",
    noun: "item",
    titleLabel: "Title",
    titlePlaceholder: "Early access",
    bodyLabel: "Description",
    bodyPlaceholder: "One sentence on why it matters.",
  },
  steps: {
    heading: "Steps",
    noun: "step",
    titleLabel: "Step title",
    titlePlaceholder: "Join the list",
    bodyLabel: "Step detail",
    bodyPlaceholder: "Leave your email and confirm it with one click.",
  },
  faq: {
    heading: "Questions",
    noun: "question",
    titleLabel: "Question",
    titlePlaceholder: "When do invites go out?",
    bodyLabel: "Answer",
    bodyPlaceholder: "In small batches, starting with the earliest signups.",
  },
  stats: {
    heading: "Stats",
    noun: "stat",
    titleLabel: "Value",
    titlePlaceholder: "e.g. 10,000+",
    bodyLabel: "Label",
    bodyPlaceholder: "people on the list",
  },
  testimonials: {
    heading: "Testimonials",
    noun: "testimonial",
    titleLabel: "Name",
    titlePlaceholder: "Customer name",
    bodyLabel: "Quote",
    bodyPlaceholder: "What they said.",
    roleLabel: "Role",
    rolePlaceholder: "Role, company",
  },
  footer: {
    heading: "Links",
    noun: "link",
    titleLabel: "Label",
    titlePlaceholder: "Twitter",
    bodyLabel: "URL",
    bodyPlaceholder: "https://x.com/yourhandle",
  },
};

export function SectionsPanel({
  config,
  onChange,
}: {
  config: WaitlistConfig;
  onChange: (sections: WaitlistSection[]) => void;
}) {
  const sections = config.sections ?? [];
  // Split must keep a section below the hero: the seeded how-it-works one,
  // or at minimum the last remaining non-footer section.
  const splitLocked = config.template === "launch";
  const nonFooterCount = sections.filter((section) => section.type !== "footer").length;
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (config.template === "custom") {
    return (
      <SettingsSection cardless title="Sections">
        <div className="py-[14px]">
          <PanelEmpty
            title="Sections are for the built-in templates"
            description="Custom markup renders exactly the HTML you write, so there is nothing to add here. Switch to a built-in template to use sections."
          />
        </div>
      </SettingsSection>
    );
  }

  const patch = (id: string, next: Partial<WaitlistSection>) => {
    onChange(sections.map((section) => (section.id === id ? { ...section, ...next } : section)));
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    const list = [...sections];
    const [moved] = list.splice(index, 1);
    list.splice(target, 0, moved);
    onChange(list);
  };

  const add = (type: WaitlistSectionType) => {
    if (sections.length >= MAX_SECTIONS) return;
    const section = defaultWaitlistSection(type);
    onChange([...sections, section]);
    setOpen((prev) => ({ ...prev, [section.id]: true }));
  };

  const isOpen = (id: string) => open[id] ?? false;

  return (
    <div className="space-y-6">
      <SettingsSection
                cardless
        title="Sections"
        action={
          <span className="text-[12px] font-[450] text-fg-warm">
            {sections.length} of {MAX_SECTIONS}
          </span>
        }
      >
        {sections.length === 0 ? (
          <div className="py-[14px]">
            <PanelEmpty
              title="No sections yet"
              description="Sections add detail below the signup form, what you are building, why it matters and the questions people ask."
            />
          </div>
        ) : (
          sections.map((section, index) => {
            const Icon = SECTION_ICONS[section.type];
            const expanded = isOpen(section.id);
            const meta = WAITLIST_SECTION_META[section.type];
            const removeLocked =
              splitLocked &&
              section.type !== "footer" &&
              (section.id === WAITLIST_SPLIT_SECTION_ID || nonFooterCount === 1);
            return (
              <div key={section.id} className="py-[12px]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setOpen((prev) => ({ ...prev, [section.id]: !expanded }))}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                    aria-expanded={expanded}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-surface-hover text-fg-muted">
                      <Icon size={13.5} strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium leading-tight text-fg-strong">
                        {meta.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[12px] font-[450] leading-tight text-fg-warm">
                        {section.heading || section.items[0]?.title || "Untitled section"}
                      </span>
                    </span>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.75}
                      className={cn(
                        "ml-auto shrink-0 text-fg-faint transition-transform",
                        !expanded && "-rotate-90",
                      )}
                    />
                  </button>
                  <span className="flex shrink-0 items-center gap-0.5">
                    <IconButton
                      icon={ChevronUp}
                      design="ghost"
                      size="xs"
                      disabled={index === 0}
                      aria-label="Move section up"
                      title="Move section up"
                      onClick={() => move(index, -1)}
                    />
                    <IconButton
                      icon={ChevronDown}
                      design="ghost"
                      size="xs"
                      disabled={index === sections.length - 1}
                      aria-label="Move section down"
                      title="Move section down"
                      onClick={() => move(index, 1)}
                    />
                    <IconButton
                      icon={Trash2}
                      design="ghost"
                      size="xs"
                      disabled={removeLocked}
                      aria-label={`Remove ${meta.label}`}
                      title={
                        removeLocked
                          ? "Split keeps this section below the hero"
                          : `Remove ${meta.label}`
                      }
                      onClick={() => onChange(sections.filter((candidate) => candidate.id !== section.id))}
                    />
                  </span>
                </div>

                {expanded && (
                  <div className="mt-3.5">
                    <SectionFields section={section} onPatch={(next) => patch(section.id, next)} />
                  </div>
                )}
              </div>
            );
          })
        )}
      </SettingsSection>

      <section className="w-full">
        <header className="flex items-end justify-between gap-3">
          <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">Add a section</h2>
          {sections.length >= MAX_SECTIONS && (
            <span className="text-[12px] font-[450] text-fg-warm">Limit reached</span>
          )}
        </header>
        <div className="mt-1.5 border-y border-[hsl(var(--card-divider))]">
          {WAITLIST_SECTION_TYPES.map((type) => {
            const meta = WAITLIST_SECTION_META[type];
            const disabled = sections.length >= MAX_SECTIONS;
            return (
              <button
                key={type}
                type="button"
                disabled={disabled}
                onClick={() => add(type)}
                className="flex w-full items-center gap-3 border-b border-[hsl(var(--card-divider))] py-3 pr-2 text-left transition-colors last:border-b-0 hover:bg-surface-hover/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="block h-[48px] w-[72px] shrink-0">
                  <SectionThumb type={type} accent={config.brand.accent} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium leading-tight text-fg-strong">
                    {meta.label}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-warm">
                    {meta.blurb}
                  </span>
                </span>
                <Plus size={14} className="shrink-0 text-fg-faint" />
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function SectionFields({
  section,
  onPatch,
}: {
  section: WaitlistSection;
  onPatch: (next: Partial<WaitlistSection>) => void;
}) {
  const itemCopy = ITEM_COPY[section.type];

  const patchItem = (index: number, next: Partial<WaitlistSection["items"][number]>) => {
    const items = [...section.items];
    items[index] = { ...items[index], ...next };
    onPatch({ items });
  };

  const removeItem = (index: number) => {
    onPatch({ items: section.items.filter((_, i) => i !== index) });
  };

  const addItem = () => {
    if (section.items.length >= WAITLIST_MAX_SECTION_ITEMS) return;
    onPatch({ items: [...section.items, { title: "", body: "" }] });
  };

  return (
    <div className="space-y-3.5">
      {section.type !== "quote" && (
        <LabeledInput
          label={
            section.type === "cta"
              ? "Prompt heading"
              : section.type === "footer"
                ? "Copyright"
                : "Heading"
          }
          value={section.heading}
          maxLength={90}
          placeholder={
            section.type === "cta"
              ? "Ready to join?"
              : section.type === "footer"
                ? "© {{year}} {{brand_name}}"
                : "Section heading"
          }
          onChange={(event) => onPatch({ heading: event.target.value })}
        />
      )}

      {section.type === "text" && (
        <LabeledTextarea
          label="Body"
          rows={4}
          value={section.body}
          maxLength={600}
          placeholder="A short paragraph."
          onChange={(event) => onPatch({ body: event.target.value })}
        />
      )}

      {section.type === "image" && (
        <>
          <LabeledTextarea
            label="Body"
            rows={3}
            value={section.body}
            maxLength={600}
            placeholder="A short line about the product."
            onChange={(event) => onPatch({ body: event.target.value })}
          />
          <LabeledInput
            label="Image URL"
            value={section.imageUrl ?? ""}
            maxLength={400}
            placeholder="https://example.com/screenshot.png"
            onChange={(event) => onPatch({ imageUrl: event.target.value })}
          />
        </>
      )}

      {section.type === "footer" && (
        <p className="text-[12px] leading-snug text-fg-warm">
          {"{{year}} and {{brand_name}} work in the copyright line."}
        </p>
      )}

      {section.type === "cta" && (
        <>
          <LabeledTextarea
            label="Prompt body"
            rows={2}
            value={section.body}
            maxLength={600}
            placeholder="Grab your spot before the next batch of invites goes out."
            onChange={(event) => onPatch({ body: event.target.value })}
          />
          <p className="text-[12px] leading-snug text-fg-warm">
            The button label comes from Content → Button label.
          </p>
        </>
      )}

      {section.type === "quote" && (
        <>
          <LabeledTextarea
            label="Quote"
            rows={3}
            value={section.body}
            maxLength={600}
            placeholder="What they said."
            onChange={(event) => onPatch({ body: event.target.value })}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <LabeledInput
              label="Name"
              value={section.attribution}
              placeholder="Customer name"
              onChange={(event) => onPatch({ attribution: event.target.value })}
            />
            <LabeledInput
              label="Role"
              value={section.role}
              placeholder="Role, company"
              onChange={(event) => onPatch({ role: event.target.value })}
            />
          </div>
        </>
      )}

      {itemCopy && (
        <div className="space-y-2.5">
          <FieldLabel
            label={itemCopy.heading}
            trailing={
              <span className="flex items-center gap-2">
                <span className="text-[12px] font-[450] text-fg-warm">
                  {section.items.length} of {WAITLIST_MAX_SECTION_ITEMS}
                </span>
                <Button
                  design="pill-ghost"
                  size="xs"
                  icon={Plus}
                  disabled={section.items.length >= WAITLIST_MAX_SECTION_ITEMS}
                  onClick={addItem}
                >
                  Add {itemCopy.noun}
                </Button>
              </span>
            }
          />
          {section.items.length === 0 && (
            <p className="rounded-[12px] border border-dashed border-[hsl(var(--border))] px-[12px] py-[12px] text-center text-[12px] text-fg-warm">
              Nothing here yet.
            </p>
          )}
          {section.items.map((item, index) => (
            <div
              key={index}
              className="rounded-[12px] border border-[hsl(var(--surface-hover))] bg-background p-3"
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg-faint">
                  {itemCopy.noun.charAt(0).toUpperCase() + itemCopy.noun.slice(1)} {index + 1}
                </span>
                <IconButton
                  icon={Trash2}
                  design="ghost"
                  size="xs"
                  aria-label={`Remove ${itemCopy.noun}`}
                  title={`Remove ${itemCopy.noun}`}
                  onClick={() => removeItem(index)}
                />
              </div>
              <div className="space-y-2.5">
                <LabeledInput
                  label={itemCopy.titleLabel}
                  value={item.title}
                  maxLength={90}
                  placeholder={itemCopy.titlePlaceholder}
                  onChange={(event) => patchItem(index, { title: event.target.value })}
                />
                {itemCopy.roleLabel && (
                  <LabeledInput
                    label={itemCopy.roleLabel}
                    value={item.role ?? ""}
                    maxLength={80}
                    placeholder={itemCopy.rolePlaceholder}
                    onChange={(event) => patchItem(index, { role: event.target.value })}
                  />
                )}
                <LabeledTextarea
                  label={itemCopy.bodyLabel}
                  rows={2}
                  value={item.body}
                  maxLength={400}
                  placeholder={itemCopy.bodyPlaceholder}
                  onChange={(event) => patchItem(index, { body: event.target.value })}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
