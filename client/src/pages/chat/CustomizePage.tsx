import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { ArrowUp, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ANSWER_FONTS,
  DEFAULT_CUSTOMIZATION,
  customizationCssVars,
  normalizeCustomization,
  type ChatCustomization,
} from "./customize-data";

const HEX = /^#[0-9a-f]{6}$/i;

function Divider() {
  return <div aria-hidden className="my-7 h-px bg-[var(--rocko-line)]" />;
}

function SectionHead({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div>
      <h2 className="font-sans text-[15px] font-medium leading-tight text-[var(--rocko-fg)]">
        {title}
      </h2>
      <p className="mt-1 max-w-[560px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
        {description}
      </p>
    </div>
  );
}

function ColorTile({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const commit = (next: string) => {
    setDraft(next);
    if (HEX.test(next)) onChange(next.toLowerCase());
  };

  return (
    <div className="flex min-w-0 items-center gap-3">
      <label className="relative size-9 shrink-0 cursor-pointer overflow-hidden rounded-[9px] border border-[var(--rocko-line-strong)]">
        <span
          aria-hidden
          className="absolute inset-0"
          style={{ backgroundColor: value }}
        />
        <input
          type="color"
          value={value}
          onChange={(event) => commit(event.target.value)}
          aria-label={label}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-[12.5px] font-medium leading-tight text-[var(--rocko-fg)]">
            {label}
          </p>
          <input
            value={draft}
            onChange={(event) => commit(event.target.value)}
            onBlur={() => setDraft(value)}
            spellCheck={false}
            aria-label={`${label} hex value`}
            className="w-[74px] shrink-0 rounded-[5px] bg-transparent px-1 py-0.5 text-right font-mono text-[10.5px] uppercase text-[var(--rocko-muted)] outline-none transition-colors hover:bg-[var(--rocko-fill)] focus:bg-[var(--rocko-surface)] focus:text-[var(--rocko-fg)] focus:ring-1 focus:ring-[var(--rocko-fg)] max-md:w-[92px] max-md:text-[16px]"
          />
        </div>
        <p className="mt-0.5 truncate text-[11px] leading-[1.4] text-[var(--rocko-muted)]">
          {description}
        </p>
      </div>
    </div>
  );
}

function Preview({ value }: { value: ChatCustomization }) {
  const previewVars = useMemo(() => customizationCssVars(value), [value]);
  return (
    <div
      className="border-y border-[var(--rocko-line-strong)] py-8"
      style={
        {
          ...previewVars,
          background: "var(--rocko-bg)",
          color: "var(--rocko-fg)",
          fontFamily: "var(--rocko-answer-font)",
        } as CSSProperties
      }
    >
      <div className="mx-auto w-full max-w-[560px] px-4">
        <div className="flex justify-end">
          <span
            className="max-w-[80%] px-3.5 py-2 text-[13px] leading-[1.5]"
            style={{
              background: "var(--rocko-soft)",
              borderRadius: `${Math.max(8, value.radius - 7)}px`,
              borderBottomRightRadius: "6px",
            }}
          >
            Can you make this feel like mine?
          </span>
        </div>

        <p
          className="mt-4 leading-[1.65]"
          style={{ fontSize: "var(--rocko-answer-size)" }}
        >
          Absolutely. The answer font, canvas colour and accent follow your
          choices, and the composer keeps the same shape everywhere.
        </p>
        <p
          className="mt-2 text-[12.5px] leading-[1.6]"
          style={{ color: "var(--rocko-muted)" }}
        >
          This is how answers will read across Rocko.
        </p>

        <div
          className="mt-5 flex items-end gap-1.5 border p-1.5"
          style={{
            background: "var(--rocko-surface)",
            borderColor: "var(--rocko-border)",
            borderRadius: "min(var(--rocko-radius), 17px)",
            boxShadow: "0 2px 10px rgba(0,0,0,0.05)",
          }}
        >
          <span
            className="min-h-[36px] min-w-0 flex-1 truncate px-3 py-[7px] text-[14px] leading-[22px]"
            style={{ color: "var(--rocko-muted)" }}
          >
            Ask Anything...
          </span>
          <span
            className="grid size-[36px] shrink-0 place-items-center"
            style={{
              background: "var(--rocko-accent)",
              color: "hsl(var(--primary-foreground))",
              borderRadius: "calc(min(var(--rocko-radius), 17px) - 7px)",
            }}
          >
            <ArrowUp className="size-4" strokeWidth={2.5} />
          </span>
        </div>
      </div>
    </div>
  );
}

export function CustomizePage() {
  const [value, setValue] = useState<ChatCustomization>({
    ...DEFAULT_CUSTOMIZATION,
  });

  const onChange = (next: ChatCustomization) => {
    setValue(normalizeCustomization(next));
  };

  const update = (patch: Partial<ChatCustomization>) => {
    onChange({ ...value, ...patch });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1080px] px-4 pb-16 pt-6 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-sans text-[15px] font-medium leading-tight text-[var(--rocko-fg)]">
              Customize
            </h1>
            <p className="mt-1 max-w-[460px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Tune how Rocko looks and reads. The preview updates as you go.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_CUSTOMIZATION })}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium text-[var(--rocko-mid-soft)] transition-colors hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)]"
          >
            <RotateCcw className="size-3.5" strokeWidth={2} />
            Reset
          </button>
        </div>

        <div className="mt-7 grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0">
            <section>
              <SectionHead
                title="Colours"
                description="Each part of the chat can carry its own colour."
              />
              <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
                <ColorTile
                  label="Background"
                  description="The message canvas"
                  value={value.background}
                  onChange={(background) => update({ background })}
                />
                <ColorTile
                  label="Surface"
                  description="Composer and cards"
                  value={value.surface}
                  onChange={(surface) => update({ surface })}
                />
                <ColorTile
                  label="Text"
                  description="Answers and chrome"
                  value={value.foreground}
                  onChange={(foreground) => update({ foreground })}
                />
                <ColorTile
                  label="Muted text"
                  description="Hints and secondary copy"
                  value={value.muted}
                  onChange={(muted) => update({ muted })}
                />
                <ColorTile
                  label="Accent"
                  description="Links, send and focus"
                  value={value.accent}
                  onChange={(accent) => update({ accent })}
                />
              </div>
            </section>

            <Divider />

            <section>
              <SectionHead
                title="Typography"
                description="The font and size Rocko uses for its answers."
              />
              <div className="mt-3 flex flex-wrap gap-1.5">
                {ANSWER_FONTS.map((font) => (
                  <button
                    key={font.id}
                    type="button"
                    onClick={() => update({ answerFont: font.id })}
                    aria-pressed={value.answerFont === font.id}
                    className={cn(
                      "h-8 rounded-[10px] px-3 text-[12.5px] transition-colors",
                      value.answerFont === font.id
                        ? "bg-[var(--rocko-fg)] font-medium text-[var(--rocko-bg)]"
                        : "text-[var(--rocko-mid-soft)] hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)]",
                    )}
                    style={{ fontFamily: font.stack }}
                  >
                    {font.label}
                  </button>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium leading-tight text-[var(--rocko-fg)]">
                    Answer size
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
                    How large answers read in the chat
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <input
                    type="range"
                    min={13}
                    max={22}
                    value={value.answerSize}
                    onChange={(event) => update({ answerSize: Number(event.target.value) })}
                    aria-label="Answer size"
                    className="h-1.5 w-[140px] cursor-pointer appearance-none rounded-full bg-[var(--rocko-line)]"
                    style={{ accentColor: value.accent }}
                  />
                  <span className="w-9 text-right font-mono text-[11px] text-[var(--rocko-muted)]">
                    {value.answerSize}px
                  </span>
                </div>
              </div>
            </section>
          </div>

          <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <SectionHead
                title="Preview"
                description="A live look at answers and the composer."
              />
              <span className="shrink-0 pb-0.5 text-[11px] font-medium text-[var(--rocko-faint)]">
                Not saved yet
              </span>
            </div>
            <div className="mt-3">
              <Preview value={value} />
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
