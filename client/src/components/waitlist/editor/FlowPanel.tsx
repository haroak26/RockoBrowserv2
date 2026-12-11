import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Layers,
  Plus,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";
import { IconButton } from "@/components/button";
import { TextButton } from "@/components/text-button";
import { TextInput } from "@/components/text-input";
import { SettingsSection, SettingsSwitchRow } from "@/components/settings-ui";
import { TinyToggle } from "@/components/ui/tiny-toggle";
import { FieldLabel, PanelEmpty } from "./controls";
import { OptionDropdown } from "./OptionDropdown";
import { fieldKeyFromLabel } from "./FieldsPanel";
import { cn } from "@/lib/utils";
import {
  WAITLIST_FLOW_PAGE_META,
  WAITLIST_MAX_FIELDS,
  WAITLIST_MAX_FLOW_PAGES,
  defaultWaitlistFlowPage,
  newWaitlistFlowPageId,
  seedWaitlistFlow,
  type WaitlistConfig,
  type WaitlistField,
  type WaitlistFieldType,
  type WaitlistFlowPage,
  type WaitlistFlowPageKind,
} from "@shared/waitlist";

const QUESTION_TYPES: { value: WaitlistFieldType; label: string }[] = [
  { value: "text", label: "Short text" },
  { value: "longtext", label: "Long text" },
  { value: "url", label: "URL" },
  { value: "select", label: "Choice" },
];

const QUESTION_LABELS: Record<WaitlistFieldType, string> = {
  text: "Question",
  longtext: "Tell us more",
  url: "Website",
  select: "Choose an option",
  email: "Email",
};

const PAGE_PRESET_ICONS: Record<WaitlistFlowPageKind, LucideIcon> = {
  welcome: Layers,
  question: Type,
  final: Check,
};

/**
 * Pages panel: turns the signup form into an ordered flow. Pages reference
 * fields in `form.fields`, so questions keep their types, validation and
 * export behaviour from the single-page form.
 */
export function FlowPanel({
  config,
  onChange,
  onOpenForm,
  onOpenContent,
  selectedPageId,
  onSelectPage,
}: {
  config: WaitlistConfig;
  onChange: (patch: Partial<WaitlistConfig>) => void;
  onOpenForm: () => void;
  onOpenContent: () => void;
  selectedPageId: string | null;
  onSelectPage: (id: string) => void;
}) {
  const flow = config.flow;
  const fields = config.form.fields;
  const pages = flow.pages;
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (config.template === "custom") {
    return (
      <SettingsSection cardless title="Pages">
        <div className="py-[14px]">
          <PanelEmpty
            title="Pages are for the built-in templates"
            description="Custom markup renders exactly the HTML you write, so there is no flow to edit. Switch to a built-in template to build a multi-page signup."
          />
        </div>
      </SettingsSection>
    );
  }

  const patchFlow = (next: Partial<typeof flow>) =>
    onChange({ flow: { ...flow, ...next } });

  const patchField = (key: string, next: Partial<WaitlistField>) =>
    onChange({
      form: {
        ...config.form,
        fields: fields.map((field) => (field.key === key ? { ...field, ...next } : field)),
      },
    });

  const uniqueKey = (label: string) =>
    fieldKeyFromLabel(label, fields.map((field) => field.key));

  const addQuestion = (page: WaitlistFlowPage, type: WaitlistFieldType) => {
    if (fields.length >= WAITLIST_MAX_FIELDS) return;
    const label = QUESTION_LABELS[type];
    const nextField: WaitlistField = {
      key: uniqueKey(label),
      label,
      type,
      required: false,
      ...(type === "select" ? { options: ["Option 1", "Option 2"] } : {}),
    };
    onChange({
      form: { ...config.form, fields: [...fields, nextField] },
      flow: {
        ...flow,
        pages: pages.map((entry) =>
          entry.id === page.id
            ? { ...entry, fieldKeys: [...entry.fieldKeys, nextField.key] }
            : entry,
        ),
      },
    });
    setOpen((prev) => ({ ...prev, [page.id]: true }));
  };

  const removeQuestion = (key: string) => {
    if (key === "email") return;
    onChange({
      form: {
        ...config.form,
        fields: fields.filter((field) => field.key !== key),
      },
      flow: {
        ...flow,
        pages: pages.map((page) => ({
          ...page,
          fieldKeys: page.fieldKeys.filter((entry) => entry !== key),
        })),
      },
    });
  };

  const moveQuestion = (key: string, fromId: string, toId: string) => {
    if (fromId === toId) return;
    const target = pages.find((page) => page.id === toId);
    if (!target || target.fieldKeys.includes(key)) return;
    patchFlow({
      pages: pages.map((page) => {
        if (page.id === fromId) {
          return { ...page, fieldKeys: page.fieldKeys.filter((entry) => entry !== key) };
        }
        if (page.id === toId) return { ...page, fieldKeys: [...page.fieldKeys, key] };
        return page;
      }),
    });
  };

  const setFieldType = (field: WaitlistField, type: WaitlistFieldType) => {
    if (type === "select" && (!field.options || field.options.length === 0)) {
      patchField(field.key, { type, options: ["Option 1", "Option 2"] });
      return;
    }
    patchField(field.key, { type });
  };

  const movePage = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    const list = [...pages];
    const [moved] = list.splice(index, 1);
    list.splice(target, 0, moved);
    patchFlow({ pages: list });
  };

  const removePage = (id: string) => {
    if (pages.length <= 1) return;
    patchFlow({ pages: pages.filter((page) => page.id !== id) });
  };

  const duplicatePage = (page: WaitlistFlowPage) => {
    const existing = fields.map((field) => field.key);
    const clones: WaitlistField[] = [];
    for (const key of page.fieldKeys) {
      const field = fields.find((entry) => entry.key === key);
      if (!field || field.key === "email") continue;
      const label = `${field.label} copy`.slice(0, 60);
      const clone = { ...field, key: fieldKeyFromLabel(label, existing), label };
      existing.push(clone.key);
      clones.push(clone);
    }
    if (fields.length + clones.length > WAITLIST_MAX_FIELDS) return;
    const copy: WaitlistFlowPage = {
      ...page,
      id: newWaitlistFlowPageId(),
      title: page.title ? `${page.title} copy` : "",
      fieldKeys: clones.map((field) => field.key),
    };
    const index = pages.findIndex((entry) => entry.id === page.id);
    const nextPages = [...pages];
    nextPages.splice(index + 1, 0, copy);
    onChange({
      form: { ...config.form, fields: [...fields, ...clones] },
      flow: { ...flow, pages: nextPages },
    });
    onSelectPage(copy.id);
    setOpen((prev) => ({ ...prev, [copy.id]: true }));
  };

  const addPage = (kind: WaitlistFlowPageKind) => {
    if (pages.length >= WAITLIST_MAX_FLOW_PAGES) return;
    const page = defaultWaitlistFlowPage(kind);
    if (kind === "welcome") {
      page.title = "Welcome";
      page.body = "Tell people what to expect, then invite them to start.";
      page.ctaLabel = "Get started";
      patchFlow({ pages: [page, ...pages] });
      onSelectPage(page.id);
      setOpen((prev) => ({ ...prev, [page.id]: true }));
      return;
    }
    if (kind === "question") {
      page.title = "One quick question";
      if (fields.length < WAITLIST_MAX_FIELDS) {
        const field = {
          key: uniqueKey("Question"),
          label: "Question",
          type: "text" as const,
          required: false,
        };
        page.fieldKeys = [field.key];
        onChange({
          form: { ...config.form, fields: [...fields, field] },
          flow: { ...flow, pages: [...pages, page] },
        });
        onSelectPage(page.id);
        setOpen((prev) => ({ ...prev, [page.id]: true }));
        return;
      }
    }
    if (kind === "final") {
      page.title = "Join the list";
    }
    patchFlow({ pages: [...pages, page] });
    onSelectPage(page.id);
    setOpen((prev) => ({ ...prev, [page.id]: true }));
  };

  const atFieldLimit = fields.length >= WAITLIST_MAX_FIELDS;
  const atPageLimit = pages.length >= WAITLIST_MAX_FLOW_PAGES;
  const placed = new Set(pages.flatMap((page) => page.fieldKeys));
  const unplaced = fields.filter((field) => !placed.has(field.key));
  const missingEmail = !placed.has("email");

  return (
    <div className="space-y-6">
      <SettingsSection cardless title="Signup flow">
        <SettingsSwitchRow
          label="Multi-page flow"
          description="Visitors move through pages with Next and Back, and the last page submits the signup."
          checked={flow.enabled}
          onCheckedChange={(checked) =>
            onChange({
              flow: checked
                ? pages.length > 0
                  ? { ...flow, enabled: true }
                  : seedWaitlistFlow(config)
                : { ...flow, enabled: false },
            })
          }
        />
        {flow.enabled && (
          <div className="py-[12px] text-[12px] leading-relaxed text-fg-warm">
            {pages.length} {pages.length === 1 ? "page" : "pages"} ·{" "}
            {pages.reduce((total, page) => total + page.fieldKeys.length, 0)} of{" "}
            {fields.length} questions placed.
            {unplaced.length > 0
              ? ` ${unplaced.length} unplaced ${
                  unplaced.length === 1 ? "question" : "questions"
                } will join the last page on save.`
              : ""}
            {missingEmail ? " Add an email question before publishing." : ""}
          </div>
        )}
      </SettingsSection>

      {flow.enabled && (
        <>
          <SettingsSection
            cardless
            title="Pages"
            action={
              <span className="text-[12px] font-[450] text-fg-warm">
                {pages.length} of {WAITLIST_MAX_FLOW_PAGES}
              </span>
            }
          >
            {pages.map((page, index) => {
              const isLast = index === pages.length - 1;
              const expanded = open[page.id] ?? false;
              const pageFields = page.fieldKeys
                .map((key) => fields.find((field) => field.key === key))
                .filter((field): field is WaitlistField => Boolean(field));
              const title =
                page.title || page.eyebrow || WAITLIST_FLOW_PAGE_META[page.kind].label;
              return (
                <div
                  key={page.id}
                  className={cn(
                    "py-[12px]",
                    selectedPageId === page.id && "-mx-2 rounded-[8px] bg-surface-hover/40 px-2",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(page.id);
                        setOpen((prev) => ({ ...prev, [page.id]: !expanded }));
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                      aria-expanded={expanded}
                    >
                      <span
                        className={cn(
                          "flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[11px] font-medium tabular-nums",
                          selectedPageId === page.id
                            ? "bg-brand/10 text-brand"
                            : "bg-surface-hover text-fg-muted",
                        )}
                      >
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-medium leading-tight text-fg-strong">
                          {title}
                        </span>
                        <span className="mt-0.5 block truncate text-[12px] font-[450] leading-tight text-fg-warm">
                          {pageFields.length}{" "}
                          {pageFields.length === 1 ? "question" : "questions"}
                          {isLast ? " · Final step" : ""}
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
                        aria-label="Move page up"
                        title="Move page up"
                        onClick={() => movePage(index, -1)}
                      />
                      <IconButton
                        icon={ChevronDown}
                        design="ghost"
                        size="xs"
                        disabled={index === pages.length - 1}
                        aria-label="Move page down"
                        title="Move page down"
                        onClick={() => movePage(index, 1)}
                      />
                      <IconButton
                        icon={Copy}
                        design="ghost"
                        size="xs"
                        aria-label="Duplicate page"
                        title="Duplicate page"
                        onClick={() => duplicatePage(page)}
                      />
                      <IconButton
                        icon={Trash2}
                        design="ghost"
                        size="xs"
                        disabled={pages.length <= 1}
                        aria-label={`Remove ${title}`}
                        title={pages.length <= 1 ? "A flow needs one page" : `Remove ${title}`}
                        onClick={() => removePage(page.id)}
                      />
                    </span>
                  </div>

                  {expanded && (
                    <div className="ml-9 mt-3 border-t border-[hsl(var(--card-divider))] pt-4">
                      <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[hsl(var(--card-divider))] px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="text-[12px] font-medium text-fg-strong">Page copy</p>
                          <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">
                            Edit the title, description, button and small print in Content.
                          </p>
                        </div>
                        <TextButton
                          onClick={() => {
                            onSelectPage(page.id);
                            onOpenContent();
                          }}
                        >
                          Edit page
                        </TextButton>
                      </div>

                      <div className="mt-4">
                        <FieldLabel
                          label="Questions"
                          hint="Answers are saved with the member after the last page."
                          trailing={
                            <span className="text-[11px] tabular-nums text-fg-faint">
                              {pageFields.length} of {fields.length}
                            </span>
                          }
                        />
                        {pageFields.length === 0 ? (
                          <p className="border-y border-[hsl(var(--card-divider))] py-3 text-center text-[12px] text-fg-warm">
                            No questions on this page.
                          </p>
                        ) : (
                          <div className="divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
                            {pageFields.map((field) => {
                              const isEmail = field.key === "email";
                              return (
                                <div key={field.key} className="flex flex-col gap-2 py-3">
                                  <div className="flex items-center gap-2">
                                    <TextInput
                                      size="sm"
                                      maxLength={60}
                                      value={field.label}
                                      aria-label="Question label"
                                      onChange={(event) =>
                                        patchField(field.key, { label: event.target.value })
                                      }
                                      className="min-w-0 flex-1"
                                    />
                                    <IconButton
                                      icon={Trash2}
                                      design="ghost"
                                      size="xs"
                                      disabled={isEmail}
                                      aria-label={`Remove ${field.label}`}
                                      title={
                                        isEmail ? "Email is required" : `Remove ${field.label}`
                                      }
                                      onClick={() => removeQuestion(field.key)}
                                    />
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                    {isEmail ? (
                                      <span className="shrink-0 rounded-[6px] border border-[hsl(var(--surface-hover))] px-2 py-1 text-[11px] text-fg-muted">
                                        Email
                                      </span>
                                    ) : (
                                      <OptionDropdown
                                        value={field.type}
                                        options={QUESTION_TYPES}
                                        onChange={(type) => setFieldType(field, type)}
                                        aria-label="Question type"
                                        menuWidth={150}
                                        triggerClassName="h-8 max-md:h-9"
                                      />
                                    )}
                                    <label className="flex items-center gap-1.5 text-[11.5px] text-fg-muted">
                                      <TinyToggle
                                        checked={isEmail ? true : field.required}
                                        disabled={isEmail}
                                        onCheckedChange={(checked) =>
                                          patchField(field.key, { required: checked })
                                        }
                                      />
                                      Required
                                    </label>
                                    {pages.length > 1 && (
                                      <OptionDropdown
                                        value={page.id}
                                        options={pages.map((entry, entryIndex) => ({
                                          value: entry.id,
                                          label: `Page ${entryIndex + 1}`,
                                        }))}
                                        onChange={(target) =>
                                          moveQuestion(field.key, page.id, target)
                                        }
                                        aria-label="Move question to page"
                                        menuWidth={120}
                                        triggerClassName="h-8 max-md:h-9"
                                      />
                                    )}
                                  </div>
                                  {field.type === "select" && (
                                    <div className="flex flex-wrap items-center gap-2 pl-0.5">
                                      <span className="text-[11.5px] text-fg-faint">
                                        Choices: {field.options?.join(", ") || "none yet"}
                                      </span>
                                      <TextButton onClick={onOpenForm}>Edit choices</TextButton>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <span className="text-[11.5px] text-fg-faint">
                            {atFieldLimit ? "Question limit reached" : "Add question"}
                          </span>
                          {!atFieldLimit &&
                            QUESTION_TYPES.map((type) => (
                              <TextButton
                                key={type.value}
                                onClick={() => addQuestion(page, type.value)}
                              >
                                {type.label}
                              </TextButton>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </SettingsSection>

          <section className="w-full">
            <header className="flex items-end justify-between gap-3">
              <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
                Add a page
              </h2>
              {atPageLimit && (
                <span className="text-[12px] font-[450] text-fg-warm">Limit reached</span>
              )}
            </header>
            <div className="mt-1.5 border-y border-[hsl(var(--card-divider))]">
              {(["welcome", "question", "final"] as const).map((kind) => {
                const meta = WAITLIST_FLOW_PAGE_META[kind];
                const Icon = PAGE_PRESET_ICONS[kind];
                return (
                  <button
                    key={kind}
                    type="button"
                    disabled={atPageLimit}
                    onClick={() => addPage(kind)}
                    className="flex w-full items-center gap-3 border-b border-[hsl(var(--card-divider))] py-3 pr-2 text-left transition-colors last:border-b-0 hover:bg-surface-hover/40 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Icon size={15} strokeWidth={1.75} className="shrink-0 text-fg-muted" />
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
        </>
      )}
    </div>
  );
}
