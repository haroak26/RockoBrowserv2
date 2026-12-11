import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import {
  ArrowUp,
  CalendarClock,
  FolderOpen,
  Inbox,
  Plus,
  Sparkles,
} from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Globe02Icon } from "@hugeicons/core-free-icons";
import { Button, IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { cn } from "@/lib/utils";
import {
  CUSTOMIZATION_PRESETS,
  CUSTOMIZATION_PRESETS as PRESETS,
  DEFAULT_CUSTOMIZATION,
  customizationCssVars,
  type CustomizationPreset,
} from "@/pages/chat/customize-data";
import {
  Card,
  CardGrid,
  COMPOSER_CONTROL,
  Chip,
  ChipRemoveButton,
  ComposerBox,
  CountPill,
  EmptyState,
  FileChip,
  HeroHeading,
  Kbd,
  ListRow,
  MenuDivider,
  MenuLabel,
  MICRO_LABEL,
  META_TEXT,
  MotionItem,
  OpenDropdown,
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
  RADIUS_CONTROL,
  RADIUS_FIELD,
  RADIUS_PANEL,
  RockoModal,
  RockoToggle,
  SectionHeading,
  StatusPill,
  TagChip,
} from "@/components/rocko";

/* ── Swatch ── */

function Swatch({ name, cssVar }: { name: string; cssVar: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className="size-8 shrink-0 rounded-[8px] border border-[var(--rocko-border)]"
        style={{ background: `var(${cssVar})` }}
      />
      <div className="min-w-0">
        <p className="text-[12px] font-medium leading-tight text-[var(--rocko-ink-soft)]">
          {name}
        </p>
        <p className="text-[10.5px] leading-tight text-[var(--rocko-muted)]">{cssVar}</p>
      </div>
    </div>
  );
}

function SwatchGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-4 py-4 sm:grid-cols-3">{children}</div>;
}

/* ── Demo section shell ── */

function Demo({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-10">
      <SectionHeading title={title} />
      {hint && <p className="mt-1 text-[12px] text-[var(--rocko-muted)]">{hint}</p>}
      <div className="mt-4 rounded-[14px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-5 shadow-rocko-ambient">
        {children}
      </div>
    </section>
  );
}

/* ── Page ── */

export default function DesignShowcase() {
  const [preset, setPreset] = useState<CustomizationPreset>(
    CUSTOMIZATION_PRESETS[0],
  );
  const [presetOpen, setPresetOpen] = useState(false);
  const [composerValue, setComposerValue] = useState("");
  const [plusOpen, setPlusOpen] = useState(false);
  const [toggleOn, setToggleOn] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [items, setItems] = useState<string[]>(["Morning brief", "Inbox sweep"]);

  useEffect(() => {
    document.title = "Rocko Design System";
  }, []);

  const themeVars = customizationCssVars(preset);

  return (
    <div
      className="rocko-theme min-h-dvh bg-[var(--rocko-bg)] text-[var(--rocko-fg)]"
      style={themeVars}
    >
      <div className="mx-auto w-full max-w-[900px] px-4 pb-24 pt-10 md:px-6">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className={MICRO_LABEL}>Rocko design system</p>
            <HeroHeading className="mt-2">Every token, every piece.</HeroHeading>
            <p className="mt-2 max-w-[520px] text-[13px] leading-relaxed text-[var(--rocko-muted)]">
              The definitive kit for all Rocko UI. Switch the theme to verify
              every surface adapts through the derived token ladder.
            </p>
          </div>
          <div className="relative">
            <OpenDropdown
              open={presetOpen}
              onClick={() => setPresetOpen((open) => !open)}
              value={preset.name}
              className="w-[150px]"
            >
              <span className="text-[12.5px] font-medium text-[var(--rocko-ink-soft)]">
                {preset.name}
              </span>
            </OpenDropdown>
            {presetOpen && (
              <>
                <OpenDropdownBackdrop onClick={() => setPresetOpen(false)} />
                <OpenDropdownMenu align="right" className="top-[calc(100%+6px)]">
                  <MenuLabel>Theme</MenuLabel>
                  {PRESETS.map((entry) => (
                    <OpenDropdownItem
                      key={entry.id}
                      selected={entry.id === preset.id}
                      onClick={() => {
                        setPreset(entry);
                        setPresetOpen(false);
                      }}
                    >
                      {entry.name}
                    </OpenDropdownItem>
                  ))}
                </OpenDropdownMenu>
              </>
            )}
          </div>
        </header>

        {/* Ink ramp */}
        <Demo title="Ink ramp" hint="Every value is a background+foreground mix, so themes stay legible.">
          <SwatchGrid>
            <Swatch name="Foreground" cssVar="--rocko-fg" />
            <Swatch name="Ink soft" cssVar="--rocko-ink-soft" />
            <Swatch name="Mid soft" cssVar="--rocko-mid-soft" />
            <Swatch name="Mid" cssVar="--rocko-mid" />
            <Swatch name="Muted" cssVar="--rocko-muted" />
            <Swatch name="Faint" cssVar="--rocko-faint" />
            <Swatch name="Ghost" cssVar="--rocko-ghost" />
          </SwatchGrid>
        </Demo>

        {/* Surfaces + lines */}
        <Demo title="Surfaces and lines" hint="Fill steps for chips, hovers, cards, and hairlines.">
          <SwatchGrid>
            <Swatch name="Background" cssVar="--rocko-bg" />
            <Swatch name="Surface" cssVar="--rocko-surface" />
            <Swatch name="Hover fill" cssVar="--rocko-hover-fill" />
            <Swatch name="Hover" cssVar="--rocko-hover" />
            <Swatch name="Soft" cssVar="--rocko-soft" />
            <Swatch name="Fill" cssVar="--rocko-fill" />
            <Swatch name="Line" cssVar="--rocko-line" />
            <Swatch name="Hairline" cssVar="--rocko-hairline" />
            <Swatch name="Border" cssVar="--rocko-border" />
            <Swatch name="Line strong" cssVar="--rocko-line-strong" />
            <Swatch name="Accent" cssVar="--rocko-accent" />
            <Swatch name="Sidebar" cssVar="--rocko-sidebar" />
          </SwatchGrid>
        </Demo>

        {/* Status */}
        <Demo title="Status" hint="Canonical verification palette; tint/text/border triples per tone.">
          <div className="flex flex-wrap items-center gap-2.5 py-2">
            <StatusPill tone="success">Running</StatusPill>
            <StatusPill tone="warning">Needs review</StatusPill>
            <StatusPill tone="danger">Failed</StatusPill>
            <StatusPill tone="info">Syncing</StatusPill>
            <span className="inline-flex h-[22px] items-center rounded-[8px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-2 text-[11.5px] font-medium text-[var(--rocko-danger-text)]">
              Bordered banner
            </span>
          </div>
        </Demo>

        {/* Radii */}
        <Demo title="Radii" hint="Concentric: panel 17px cap, control = panel − 7, field = panel − 10.">
          <div className="flex flex-wrap items-center gap-4 py-3">
            <div className={cn("grid size-16 place-items-center border border-[var(--rocko-border)] bg-[var(--rocko-fill)]", RADIUS_PANEL)}>
              <span className={MICRO_LABEL}>Panel</span>
            </div>
            <div className={cn("grid size-16 place-items-center border border-[var(--rocko-border)] bg-[var(--rocko-fill)]", RADIUS_CONTROL)}>
              <span className={MICRO_LABEL}>Ctrl</span>
            </div>
            <div className={cn("grid size-16 place-items-center border border-[var(--rocko-border)] bg-[var(--rocko-fill)]", RADIUS_FIELD)}>
              <span className={MICRO_LABEL}>Field</span>
            </div>
            <div className="grid size-16 place-items-center rounded-full border border-[var(--rocko-border)] bg-[var(--rocko-fill)]">
              <span className={MICRO_LABEL}>Pill</span>
            </div>
          </div>
        </Demo>

        {/* Type */}
        <Demo title="Typography" hint="Inter everywhere; display tracking −0.02em, micro labels uppercase +0.04em.">
          <div className="space-y-5 py-3">
            <HeroHeading>Let&apos;s get to work.</HeroHeading>
            <p className="text-[15px] font-medium text-[var(--rocko-fg)]">
              Page title — 15px medium
            </p>
            <p className="text-[14px] leading-[22px] text-[var(--rocko-ink-soft)]">
              Composer body — 14px / 22px
            </p>
            <p className="text-[13px] leading-[1.4] text-[var(--rocko-ink-soft)]">
              Row label — 13px medium
            </p>
            <p className="text-[12px] text-[var(--rocko-muted)]">
              Row description — 12px muted
            </p>
            <p className={MICRO_LABEL}>Micro label — 9.5px uppercase</p>
            <p className={META_TEXT}>Meta text — 11px medium muted</p>
            <div className="flex items-center gap-2">
              <Kbd>/routines</Kbd>
              <Kbd>Esc</Kbd>
            </div>
          </div>
        </Demo>

        {/* Buttons */}
        <Demo title="Buttons" hint="140ms minimum press feedback, 0.97 scale, ink chrome with brand reserved for the send action.">
          <div className="flex flex-wrap items-center gap-2.5 py-2">
            <Button size="sm">Primary</Button>
            <Button design="secondary" size="sm">
              Secondary
            </Button>
            <Button design="outline" size="sm">
              Outline
            </Button>
            <Button design="ghost" size="sm">
              Ghost
            </Button>
            <Button design="pill" size="xs" className="px-3">
              Save
            </Button>
            <Button design="pill-secondary" size="xs" className="px-3">
              Cancel
            </Button>
            <IconButton icon={Plus} design="outline" size="sm" />
            <IconButton icon={ArrowUp} design="brand" size="md" className={RADIUS_CONTROL} />
            <RockoToggle checked={toggleOn} onCheckedChange={setToggleOn} />
          </div>
        </Demo>

        {/* Composer */}
        <Demo title="Composer" hint="The prompt-box grammar: panel radius, 6px inset, ambient shadow, plus→X spring.">
          <div className="relative">
            <ComposerBox
              value={composerValue}
              onChange={setComposerValue}
              onSubmit={() => setComposerValue("")}
              placeholder="Ask Anything..."
              actions={
                <>
                  <IconButton
                    design="ghost"
                    size="md"
                    className={cn(RADIUS_CONTROL, COMPOSER_CONTROL, "text-[var(--rocko-mid)] [&>svg]:h-[18px] [&>svg]:w-[18px]", plusOpen && "bg-[var(--rocko-soft)]")}
                    onClick={() => setPlusOpen((open) => !open)}
                    aria-expanded={plusOpen}
                    aria-label={plusOpen ? "Close menu" : "Open menu"}
                  >
                    <Plus
                      strokeWidth={2}
                      className={cn("origin-center transition-transform duration-300 ease-spring", plusOpen && "rotate-45")}
                    />
                  </IconButton>
                  <IconButton
                    design="brand"
                    size="md"
                    className={cn(RADIUS_CONTROL, COMPOSER_CONTROL)}
                    aria-label="Send message"
                  >
                    <ArrowUp strokeWidth={2.5} />
                  </IconButton>
                </>
              }
            />
            {plusOpen && <OpenDropdownBackdrop onClick={() => setPlusOpen(false)} />}
            {plusOpen && (
              <OpenDropdownMenu
                side="top"
                align="left"
                variant="composer"
                style={{ left: 0, bottom: "calc(100% - 8px)", zIndex: 30 }}
                className="right-auto w-[220px]"
              >
                <OpenDropdownItem variant="composer">Attach files</OpenDropdownItem>
                <MenuDivider />
                <OpenDropdownItem variant="composer">Connect project</OpenDropdownItem>
                <OpenDropdownItem variant="composer">Add sites to search</OpenDropdownItem>
              </OpenDropdownMenu>
            )}
          </div>
        </Demo>

        {/* Chips */}
        <Demo title="Chips" hint="Filled file chips, outlined value chips, count/tag pills.">
          <div className="space-y-3 py-2">
            <div className="flex flex-wrap items-end gap-2">
              <FileChip
                name="Q4-report.pdf"
                meta="PDF"
                onRemove={() => undefined}
              />
              <Chip
                icon={
                  <HugeiconsIcon
                    icon={Globe02Icon}
                    size={13}
                    strokeWidth={1.8}
                    className="shrink-0 text-[var(--rocko-muted)]"
                  />
                }
                onRemove={() => undefined}
              >
                example.com
              </Chip>
              <CountPill>12 routines</CountPill>
              <TagChip>ROUTINE</TagChip>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-[8px] bg-[var(--rocko-fill)] px-2.5 py-1.5 text-[12px] text-[var(--rocko-ink-soft)]">
                Chip with remove
              </span>
              <ChipRemoveButton onClick={() => undefined} label="Remove" />
            </div>
          </div>
        </Demo>

        {/* Inputs */}
        <Demo title="Fields" hint="Stone-filled text fields at 10px radius; labels 12px medium.">
          <div className="grid max-w-[420px] gap-4 py-2">
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-fg-soft">
                Project name
              </span>
              <TextInput placeholder="Acme launch" size="sm" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-fg-soft">
                Schedule
              </span>
              <OpenDropdown value="Every morning" className="rounded-[10px]" />
            </label>
          </div>
        </Demo>

        {/* Rows */}
        <Demo title="Rows" hint="Hover-reveal actions, soft hover fill, ghost chevron.">
          <div className="-mx-2 py-0">
            <ListRow
              label="Summarize my inbox"
              description="Every morning at 8am"
              trailing={<span className="text-[12px] text-[var(--rocko-muted)]">8:00</span>}
              actions={<ChipRemoveButton onClick={() => undefined} label="Remove" />}
            />
            <ListRow
              label="Watch competitor pages"
              description="Weekly diff report"
              trailing={<span className="text-[12px] text-[var(--rocko-muted)]">Mon</span>}
              actions={<ChipRemoveButton onClick={() => undefined} label="Remove" />}
            />
          </div>
        </Demo>

        {/* Cards */}
        <Demo title="Cards" hint="Border-defined, never shadowed; 16px radius, 10px gutter grid.">
          <CardGrid>
            {["Launch tracker", "Research desk"].map((name) => (
              <Card key={name}>
                <div className="flex items-start gap-3 p-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-[var(--rocko-fill)] text-[var(--rocko-mid-soft)]">
                    <Sparkles className="size-[18px]" strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0">
                    <h3 className="line-clamp-2 text-[14.5px] font-semibold leading-5 tracking-[-0.01em] text-[var(--rocko-fg)]">
                      {name}
                    </h3>
                    <p className="mt-0.5 text-[12px] text-[var(--rocko-muted)]">
                      Updated 2h ago
                    </p>
                  </div>
                </div>
                <div className="mt-auto flex items-center justify-between gap-3 border-t border-[var(--rocko-border)] py-2.5 pl-3.5 pr-2.5">
                  <span className="text-[12.5px] font-medium tabular-nums text-[var(--rocko-fg)]">
                    3 sources
                  </span>
                  <TagChip>PROJECT</TagChip>
                </div>
              </Card>
            ))}
          </CardGrid>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            <EmptyState
              compact
              icon={CalendarClock}
              title="No routines yet — ask Rocko to automate something."
            />
            <EmptyState
              icon={FolderOpen}
              title="No projects"
              body="Projects hold the files and sites Rocko works from."
              action={
                <Button size="sm">
                  <Plus /> New project
                </Button>
              }
            />
          </div>
        </Demo>

        {/* Motion */}
        <Demo title="Motion" hint="One spring curve — cubic-bezier(0.22, 1, 0.36, 1) — at 250ms with layout settling.">
          <div className="py-2">
            <Button design="secondary" size="xs" onClick={() => setItems((current) => [...current, `Task ${current.length + 1}`])}>
              <Plus /> Add item
            </Button>
            <ul className="mt-3 space-y-1.5">
              <AnimatePresence initial={false}>
                {items.map((item) => (
                  <MotionItem key={item}>
                    <ListRow
                      label={item}
                      trailing={<ChipRemoveButton onClick={() => setItems((current) => current.filter((entry) => entry !== item))} label="Remove" />}
                    />
                  </MotionItem>
                ))}
              </AnimatePresence>
            </ul>
          </div>
        </Demo>

        {/* Terminal */}
        <Demo title="Terminal" hint="The shell surface keeps its own canvas in every theme; the ANSI palette follows the tokens.">
          <div className="overflow-hidden rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-terminal-bg)]">
            <div className="flex h-8 items-center gap-2 border-b border-[var(--rocko-hairline)] bg-[var(--rocko-sidebar)] px-2.5">
              <span aria-hidden className="size-1.5 rounded-full bg-[var(--rocko-success)]" />
              <span className={MICRO_LABEL}>Connected</span>
            </div>
            <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[11.5px] leading-[1.7] text-[var(--rocko-terminal-fg)]">
              <span className="text-[var(--rocko-terminal-green)]">$</span>{" "}
              <span className="text-[var(--rocko-terminal-bright-blue)]">pnpm</span>{" "}
              <span className="text-[var(--rocko-terminal-bright-yellow)]">dev</span>
              {"\n"}
              <span className="text-[var(--rocko-terminal-muted,var(--rocko-terminal-bright-black)]">VITE v5.4.19  ready in 412 ms</span>
              {"\n\n"}
              <span className="text-[var(--rocko-terminal-green)]">✓</span>{" "}
              Local:{" "}
              <span className="text-[var(--rocko-terminal-cyan)]">http://localhost:5173/</span>
              {"\n"}
              <span className="text-[var(--rocko-terminal-green)]">$</span>{" "}
              <span className="inline-block h-3 w-1.5 bg-[var(--rocko-terminal-cursor)] align-middle" />
            </pre>
          </div>
          <div className="mt-4">
            <SwatchGrid>
              <Swatch name="Terminal bg" cssVar="--rocko-terminal-bg" />
              <Swatch name="Terminal fg" cssVar="--rocko-terminal-fg" />
              <Swatch name="Green" cssVar="--rocko-terminal-green" />
              <Swatch name="Blue" cssVar="--rocko-terminal-blue" />
              <Swatch name="Yellow" cssVar="--rocko-terminal-yellow" />
              <Swatch name="Cyan" cssVar="--rocko-terminal-cyan" />
            </SwatchGrid>
          </div>
        </Demo>

        {/* Modal */}
        <Demo title="Modal" hint="Scrim + 1px blur, 16px radius, modal shadow, spring entrance.">
          <div className="py-2">
            <Button design="secondary" size="sm" onClick={() => setModalOpen(true)}>
              <Inbox /> Open modal
            </Button>
          </div>
        </Demo>
      </div>

      <RockoModal open={modalOpen} onClose={() => setModalOpen(false)}>
        <h2 className="text-[15px] font-medium text-[var(--rocko-fg)]">
          Confirm removal
        </h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--rocko-muted)]">
          The routine stops running after removal. History stays in the chat.
        </p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button design="pill-secondary" size="xs" className="px-3" onClick={() => setModalOpen(false)}>
            Cancel
          </Button>
          <Button design="pill" size="xs" className="px-3" onClick={() => setModalOpen(false)}>
            Remove
          </Button>
        </div>
      </RockoModal>
    </div>
  );
}
