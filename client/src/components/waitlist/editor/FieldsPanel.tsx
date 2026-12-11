import { useEffect, useState, type ReactNode } from "react";
import {
  AlignLeft,
  ChevronDown,
  ChevronUp,
  Link as LinkIcon,
  ListChecks,
  Mail,
  Plus,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";
import { Button, IconButton } from "@/components/button";
import { SettingsSection } from "@/components/settings-ui";
import { TextInput } from "@/components/text-input";
import { TinyToggle } from "@/components/ui/tiny-toggle";
import { FieldLabel, LabeledInput } from "./controls";
import { OptionDropdown } from "./OptionDropdown";
import { cn } from "@/lib/utils";
import {
  WAITLIST_MAX_FIELDS,
  type WaitlistConfig,
  type WaitlistField,
  type WaitlistFieldType,
} from "@shared/waitlist";

const MAX_FIELDS = WAITLIST_MAX_FIELDS;
const FIELD_LABEL_MAX = 60;
const FIELD_PLACEHOLDER_MAX = 120;
const FIELD_KEY_MAX = 40;
const FIELD_OPTION_MAX = 60;
const MAX_FIELD_OPTIONS = 12;

const FIELD_TYPE_OPTIONS: { value: WaitlistFieldType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "longtext", label: "Long text" },
  { value: "email", label: "Email" },
  { value: "url", label: "URL" },
  { value: "select", label: "Choice" },
];

const FIELD_TYPE_LABELS: Record<WaitlistFieldType, string> = {
  text: "Text",
  longtext: "Long text",
  email: "Email",
  url: "URL",
  select: "Choice",
};

const FIELD_TYPE_ICONS: Record<WaitlistFieldType, LucideIcon> = {
  text: Type,
  longtext: AlignLeft,
  email: Mail,
  url: LinkIcon,
  select: ListChecks,
};

/** Cards shown under "Add a field", same block design as section pickers. */
const FIELD_TYPE_META: {
  value: WaitlistFieldType;
  label: string;
  blurb: string;
  icon: LucideIcon;
}[] = [
  {
    value: "text",
    label: "Text",
    blurb: "A short answer: a name or company.",
    icon: Type,
  },
  {
    value: "longtext",
    label: "Long text",
    blurb: "A few sentences: like a use case or intro.",
    icon: AlignLeft,
  },
  {
    value: "url",
    label: "URL",
    blurb: "A link: a website or social profile.",
    icon: LinkIcon,
  },
  {
    value: "select",
    label: "Choice",
    blurb: "A dropdown: options you define.",
    icon: ListChecks,
  },
];

const DEFAULT_FIELD_LABELS: Record<WaitlistFieldType, string> = {
  text: "Company",
  longtext: "Use case",
  email: "Email",
  url: "Website",
  select: "Role",
};

export function fieldKeyFromLabel(label: string, existing: string[]): string {
  const base = label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, FIELD_KEY_MAX)
    .replace(/^[^a-z]+/, "");
  return ensureUniqueFieldKey(base || "field", existing);
}

export function ensureUniqueFieldKey(key: string, existing: string[]): string {
  const seed = key || "field";
  if (!existing.includes(seed)) return seed;
  for (let i = 2; i < 100; i++) {
    const suffix = `_${i}`;
    const candidate = `${seed.slice(0, FIELD_KEY_MAX - suffix.length)}${suffix}`;
    if (!existing.includes(candidate)) return candidate;
  }
  const suffix = `_${Date.now().toString(36)}`;
  return `${seed.slice(0, FIELD_KEY_MAX - suffix.length)}${suffix}`;
}

/** Lowercase, underscores, no leading digits. Empty is allowed while typing. */
export function sanitizeFieldKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, FIELD_KEY_MAX);
}

/** Heals empty or duplicate keys and drops blank choice options. Run before saving. */
export function normalizeFieldKeys(fields: WaitlistField[]): WaitlistField[] {
  const seen: string[] = [];
  return fields.map((field) => {
    const options = Array.isArray(field.options)
      ? field.options
          .map((option) => option.trim().slice(0, FIELD_OPTION_MAX))
          .filter(Boolean)
          .slice(0, MAX_FIELD_OPTIONS)
      : undefined;
    const optionsChanged =
      !!options &&
      (options.length !== field.options!.length ||
        options.some((option, index) => option !== field.options![index]));

    if (field.key === "email") {
      seen.push("email");
      return optionsChanged ? { ...field, options } : field;
    }
    const key = ensureUniqueFieldKey(field.key || fieldKeyFromLabel(field.label, seen), seen);
    seen.push(key);
    if (key === field.key && !optionsChanged) return field;
    return { ...field, key, ...(optionsChanged ? { options } : {}) };
  });
}

export function FieldsPanel({
  config,
  onChange,
  footer,
}: {
  config: WaitlistConfig;
  onChange: (fields: WaitlistField[]) => void;
  /** Rendered under the fields editor, above the add-field picker (save bar). */
  footer?: ReactNode;
}) {
  const fields = config.form.fields;

  const patch = (index: number, next: Partial<WaitlistField>) => {
    const list = [...fields];
    list[index] = { ...list[index], ...next };
    onChange(list);
  };

  const commitKey = (index: number, raw: string) => {
    const others = fields.filter((_, i) => i !== index).map((field) => field.key);
    const clean = raw || fieldKeyFromLabel(fields[index].label, others);
    patch(index, { key: ensureUniqueFieldKey(clean, others) });
  };

  const atLimit = fields.length >= MAX_FIELDS;
  const [open, setOpen] = useState<Record<number, boolean>>({});

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= fields.length) return;
    const list = [...fields];
    const [moved] = list.splice(index, 1);
    list.splice(target, 0, moved);
    onChange(list);
  };

  const addField = (type: WaitlistFieldType) => {
    if (atLimit || type === "email") return;
    const existing = fields.map((field) => field.key);
    const label = DEFAULT_FIELD_LABELS[type];
    onChange([
      ...fields,
      { key: fieldKeyFromLabel(label, existing), label, type, required: false },
    ]);
    setOpen((prev) => ({ ...prev, [fields.length]: true }));
  };

  return (
    <div className="space-y-6">
      <SettingsSection
                cardless
        title="Form fields"
        action={
          <span className="text-[12px] font-[450] text-fg-warm">
            {fields.length} of {MAX_FIELDS}
          </span>
        }
      >
        {fields.map((field, index) => {
          const isEmail = field.key === "email";
          const expanded = open[index] ?? false;
          const Icon = FIELD_TYPE_ICONS[field.type] ?? Type;
          return (
            <div key={`${field.key || "field"}-${index}`} className="py-[12px]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOpen((prev) => ({ ...prev, [index]: !expanded }))}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                  aria-expanded={expanded}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-surface-hover text-fg-muted">
                    <Icon size={13.5} strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium leading-tight text-fg-strong">
                      {field.label || "Untitled field"}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] font-[450] leading-tight text-fg-warm">
                      {FIELD_TYPE_LABELS[field.type] ?? field.type}
                      {field.required || isEmail ? " · Required" : ""}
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
                    aria-label="Move field up"
                    title="Move field up"
                    onClick={() => move(index, -1)}
                  />
                  <IconButton
                    icon={ChevronDown}
                    design="ghost"
                    size="xs"
                    disabled={index === fields.length - 1}
                    aria-label="Move field down"
                    title="Move field down"
                    onClick={() => move(index, 1)}
                  />
                  <IconButton
                    icon={Trash2}
                    design="ghost"
                    size="xs"
                    disabled={isEmail}
                    aria-label={`Remove ${field.label}`}
                    title={`Remove ${field.label}`}
                    onClick={() => onChange(fields.filter((_, i) => i !== index))}
                  />
                </span>
              </div>

              {expanded && (
                <div className="ml-9 mt-3 grid gap-3 border-t border-[hsl(var(--card-divider))] pt-4 sm:grid-cols-2">
                  <LabeledInput
                    label="Label"
                    size="sm"
                    value={field.label}
                    maxLength={FIELD_LABEL_MAX}
                    placeholder="Full name"
                    onChange={(event) => patch(index, { label: event.target.value })}
                  />
                  <div className="min-w-0">
                    <FieldLabel label="Type" />
                    <OptionDropdown
                      value={field.type}
                      options={FIELD_TYPE_OPTIONS}
                      onChange={(type) => patch(index, { type })}
                      disabled={isEmail}
                      aria-label="Field type"
                      menuWidth={180}
                      // Match the Label / Placeholder inputs so the card reads evenly.
                      triggerClassName="h-[36px] max-md:h-[40px]"
                    />
                  </div>

                  <div className="min-w-0">
                    <FieldLabel label="Variable" />
                    <VariableInput
                      value={field.key}
                      disabled={isEmail}
                      onCommit={(key) => commitKey(index, key)}
                    />
                  </div>
                  <LabeledInput
                    label="Placeholder"
                    size="sm"
                    value={field.placeholder ?? ""}
                    maxLength={FIELD_PLACEHOLDER_MAX}
                    placeholder={field.label}
                    onChange={(event) => patch(index, { placeholder: event.target.value })}
                  />

                  {field.type === "select" && (
                    <OptionsEditor
                      options={field.options ?? []}
                      onChange={(options) => patch(index, { options })}
                    />
                  )}

                  <div className="flex items-center justify-between gap-3 sm:col-span-2">
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium leading-tight text-fg-strong">
                        Required
                      </span>
                      <span className="mt-0.5 block text-[12px] font-[450] leading-tight text-fg-warm">
                        People must fill this in before joining.
                      </span>
                    </span>
                    <TinyToggle
                      checked={isEmail ? true : field.required}
                      disabled={isEmail}
                      onCheckedChange={(checked) => patch(index, { required: checked })}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </SettingsSection>

      {footer}

      <section className="w-full">
        <header className="flex items-end justify-between gap-3">
          <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
            Add a field
          </h2>
          {atLimit && (
            <span className="text-[12px] font-[450] text-fg-warm">Limit reached</span>
          )}
        </header>
        <div className="mt-1.5 border-y border-[hsl(var(--card-divider))]">
          {FIELD_TYPE_META.map((meta) => {
            const disabled = atLimit;
            const Icon = meta.icon;
            return (
              <button
                key={meta.value}
                type="button"
                disabled={disabled}
                onClick={() => addField(meta.value)}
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
    </div>
  );
}

/**
 * Choice options as one row per option. Blank rows are dropped on blur, and
 * saving trims and caps the list again so the API always sees clean values.
 */
function OptionsEditor({
  options,
  onChange,
}: {
  options: string[];
  onChange: (options: string[]) => void;
}) {
  const update = (index: number, value: string) => {
    const next = [...options];
    next[index] = value;
    onChange(next);
  };

  const commit = (index: number) => {
    const value = (options[index] ?? "").trim().slice(0, FIELD_OPTION_MAX);
    const next = [...options];
    if (!value) {
      next.splice(index, 1);
    } else {
      next[index] = value;
    }
    onChange(next);
  };

  const remove = (index: number) => onChange(options.filter((_, i) => i !== index));

  const add = () => {
    if (options.length >= MAX_FIELD_OPTIONS) return;
    onChange([...options, ""]);
  };

  return (
    <div className="min-w-0 sm:col-span-2">
      <FieldLabel
        label="Options"
        trailing={
          <Button
            design="pill-ghost"
            size="xs"
            icon={Plus}
            disabled={options.length >= MAX_FIELD_OPTIONS}
            onClick={add}
          >
            Add option
          </Button>
        }
      />
      {options.length === 0 ? (
        <p className="border-y border-[hsl(var(--card-divider))] py-3 text-center text-[12px] text-fg-warm">
          No options yet.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {options.map((option, index) => (
            <div key={index} className="flex items-center gap-2">
              <TextInput
                value={option}
                size="sm"
                maxLength={FIELD_OPTION_MAX}
                placeholder={`Option ${index + 1}`}
                onChange={(event) => update(index, event.target.value)}
                onBlur={() => commit(index)}
                className="flex-1"
              />
              <IconButton
                icon={Trash2}
                design="ghost"
                size="xs"
                aria-label={`Remove option ${index + 1}`}
                title={`Remove option ${index + 1}`}
                onClick={() => remove(index)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Monospace variable editor that shows the `{{field:…}}` wrapper. Values are
 * committed on blur so deleting mid-edit never produces an invalid key.
 */
function VariableInput({
  value,
  disabled,
  onCommit,
}: {
  value: string;
  disabled?: boolean;
  onCommit: (key: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);

  return (
    <div
      className={cn(
        "flex h-9 min-w-0 items-center rounded-[10px] border border-[hsl(var(--surface-hover))] bg-background px-2.5 font-mono text-[12.5px]",
        disabled ? "pointer-events-none cursor-not-allowed opacity-50" : "",
      )}
    >
      <span className="shrink-0 select-none text-fg-faint">{"{{field:"}</span>
      <input
        value={draft}
        disabled={disabled}
        maxLength={FIELD_KEY_MAX}
        spellCheck={false}
        aria-label="Variable name"
        placeholder="variable"
        className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-fg-faint disabled:cursor-not-allowed"
        onChange={(event) => setDraft(sanitizeFieldKey(event.target.value))}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          onCommit(draft);
        }}
      />
      <span className="shrink-0 select-none text-fg-faint">{"}}"}</span>
      <span className="shrink-0 select-none pl-1.5 text-[11px] tabular-nums text-fg-faint">
        {draft.length}/{FIELD_KEY_MAX}
      </span>
    </div>
  );
}
