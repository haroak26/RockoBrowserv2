import { Fragment, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  FileText,
  Mail,
  MessageSquare,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type ToolKind = "form" | "sheet" | "email" | "board";

type Tool = {
  id: string;
  label: string;
  detail: string;
  friction: string;
  icon: LucideIcon;
  kind: ToolKind;
};

const TOOLS: Tool[] = [
  {
    id: "form",
    label: "Form builder",
    detail: "Collects the signup",
    friction: "Then the email has to be moved somewhere else by hand.",
    icon: FileText,
    kind: "form",
  },
  {
    id: "sheet",
    label: "Spreadsheet",
    detail: "Row 1,482",
    friction: "Someone copies rows across and the sheet becomes the source of truth.",
    icon: Table2,
    kind: "sheet",
  },
  {
    id: "email",
    label: "Email tool",
    detail: "Manual sends",
    friction: "The launch note goes out to whoever made the latest export.",
    icon: Mail,
    kind: "email",
  },
  {
    id: "board",
    label: "Feedback board",
    detail: "Another login",
    friction: "The same people sign up again to ask for the thing they already asked for.",
    icon: MessageSquare,
    kind: "board",
  },
];

function ToolPreview({ kind }: { kind: ToolKind }) {
  if (kind === "form") {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[8px] font-medium text-fg-faint">Email</span>
          <span className="text-[7.5px] text-fg-faint">Required</span>
        </div>
        <div className="rounded-[4px] bg-[hsl(var(--stone))] px-2 py-1.5 text-[8px] text-fg-faint">
          you@company.com
        </div>
        <div className="flex h-5 w-[74px] items-center justify-center rounded-[3px] bg-foreground text-[7.5px] font-medium text-background">
          Join waitlist
        </div>
      </div>
    );
  }

  if (kind === "sheet") {
    return (
      <div className="overflow-hidden rounded-[4px] border border-[hsl(var(--card-divider))]">
        <div className="grid grid-cols-[1fr_0.55fr] bg-[hsl(var(--stone))] px-1.5 py-0.5 text-[7px] font-medium text-fg-faint">
          <span>Email</span>
          <span>Joined</span>
        </div>
        <div className="divide-y divide-[hsl(var(--card-divider))]">
          {[
            ["ada@...", "12 Nov"],
            ["lin@...", "11 Nov"],
            ["sam@...", "09 Nov"],
          ].map(([email, date]) => (
            <div
              key={email}
              className="grid grid-cols-[1fr_0.55fr] px-1.5 py-0.5 text-[7.5px] text-fg-muted"
            >
              <span className="truncate">{email}</span>
              <span>{date}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (kind === "email") {
    return (
      <div>
        <p className="text-[7.5px] text-fg-faint">Subject</p>
        <p className="mt-0.5 text-[9px] font-medium text-foreground">Launch day</p>
        <div className="mt-1.5 flex items-center justify-between">
          <span className="text-[7.5px] text-fg-faint">248 recipients</span>
          <span className="rounded-[3px] bg-foreground px-1.5 py-0.5 text-[7px] font-medium text-background">
            Send
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {[
        ["24", "Dark mode"],
        ["11", "API keys"],
      ].map(([votes, label]) => (
        <div
          key={label}
          className="flex items-center gap-1.5 rounded-[3px] bg-[hsl(var(--stone))] px-1.5 py-1"
        >
          <span className="text-[7px] font-medium text-brand">▲ {votes}</span>
          <span className="truncate text-[7.5px] text-foreground">{label}</span>
        </div>
      ))}
    </div>
  );
}

function ToolCard({
  tool,
  active,
  onSelect,
}: {
  tool: Tool;
  active: boolean;
  onSelect: () => void;
}) {
  const Icon = tool.icon;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex flex-1 flex-col rounded-[12px] p-4 text-left transition-colors duration-200",
        active
          ? "bg-[hsl(var(--stone))]"
          : "bg-[hsl(var(--auth-panel-bg))] hover:bg-[hsl(var(--stone))]",
      )}
    >
      <span className="flex items-center gap-1.5 text-[11px] font-medium text-fg-muted">
        <Icon size={12} strokeWidth={2} />
        {tool.label}
      </span>
      <span className="mt-3 rounded-[8px] bg-background p-2.5">
        <ToolPreview kind={tool.kind} />
      </span>
      <span className="mt-2.5 text-[10.5px] text-fg-faint">{tool.detail}</span>
    </button>
  );
}

function Handoff({ index, reduceMotion }: { index: number; reduceMotion: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="relative flex items-center justify-center py-1 lg:w-10 lg:py-0"
    >
      <span className="hidden h-px w-7 border-t border-dashed border-[hsl(var(--stone-border))] lg:block" />
      <span className="h-5 border-l border-dashed border-[hsl(var(--stone-border))] lg:hidden" />
      <motion.span
        className="absolute h-1.5 w-1.5 rounded-full bg-brand/60"
        animate={reduceMotion ? undefined : { opacity: [0.35, 1, 0.35] }}
        transition={{
          duration: 2.4,
          repeat: Infinity,
          ease: "easeInOut",
          delay: index * 0.2,
        }}
      />
    </div>
  );
}

function StackView({
  activeTool,
  onSelectTool,
  reduceMotion,
}: {
  activeTool: string;
  onSelectTool: (id: string) => void;
  reduceMotion: boolean;
}) {
  const active = TOOLS.find((tool) => tool.id === activeTool) ?? TOOLS[0];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="w-full"
    >
      <div className="flex flex-col items-stretch gap-2 lg:flex-row lg:items-center">
        {TOOLS.map((tool, index) => (
          <Fragment key={tool.id}>
            <ToolCard
              tool={tool}
              active={tool.id === active.id}
              onSelect={() => onSelectTool(tool.id)}
            />
            {index < TOOLS.length - 1 ? (
              <Handoff index={index} reduceMotion={reduceMotion} />
            ) : null}
          </Fragment>
        ))}
      </div>

      <div className="mt-5 flex flex-col gap-2 text-[11px] text-fg-faint sm:flex-row sm:items-center sm:justify-between">
        <span>Four tools, three handoffs, one CSV.</span>
        <p className="max-w-[460px] text-[12px] leading-[1.6] text-fg-muted">
          <span className="font-medium text-foreground">{active.label}:</span>{" "}
          {active.friction}
        </p>
      </div>
    </motion.div>
  );
}

const WAITIMO_STEPS = [
  { label: "Waitlist", detail: "Collect" },
  { label: "Members", detail: "One list" },
  { label: "Feedback", detail: "Vote + comment" },
  { label: "Releases", detail: "Notify voters" },
];

function RockoView({ reduceMotion }: { reduceMotion: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="w-full"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <span className="inline-flex items-center gap-2">
          <img src="/RockoSymbol.png" alt="" className="h-6 w-6" />
          <span className="text-[13px] font-medium text-foreground">Rocko</span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-fg-faint">
          <span className="h-1.5 w-1.5 rounded-[2px] bg-brand" />
          One workspace
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {WAITIMO_STEPS.map((step) => (
          <div
            key={step.label}
            className="flex items-center justify-between rounded-[10px] bg-[hsl(var(--auth-panel-bg))] px-3 py-2.5"
          >
            <span className="text-[12.5px] font-medium text-foreground">
              {step.label}
            </span>
            <span className="text-[11px] text-fg-faint">{step.detail}</span>
          </div>
        ))}
      </div>

      <div className="relative mt-5 h-px w-full bg-[hsl(var(--card-divider))]">
        <motion.span
          className="absolute top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-brand"
          animate={reduceMotion ? undefined : { left: ["2%", "98%", "2%"] }}
          transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>

      <p className="mt-3 text-[11.5px] leading-[1.6] text-fg-faint">
        The same member joins the waitlist, votes on feedback and gets the release email.
      </p>
    </motion.div>
  );
}

const MODES = [
  { value: "stack" as const, label: "The usual stack" },
  { value: "waitimo" as const, label: "With Rocko" },
];

export function WhyRocko() {
  const [mode, setMode] = useState<"stack" | "waitimo">("stack");
  const [activeTool, setActiveTool] = useState(TOOLS[0].id);
  const reduceMotion = useReducedMotion() ?? false;

  return (
    <div>
      <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <div className="flex gap-4">
          <span
            aria-hidden="true"
            className="mt-1 h-7 w-[2px] shrink-0 rounded-full bg-brand"
          />
          <div className="max-w-[600px]">
            <h2 className="text-balance font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px] md:text-[28px]">
              Why Rocko
            </h2>
            <p className="mt-2.5 text-[14px] font-normal leading-[1.65] text-fg-muted md:text-[15px]">
              Most launches run on a form builder, a spreadsheet and a few manual
              handoffs. Rocko folds that stack into one loop.
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Why Rocko"
          className="flex shrink-0 items-center gap-5 md:pb-1"
        >
          {MODES.map((item) => {
            const selected = mode === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setMode(item.value)}
                className={cn(
                  "relative pb-1.5 text-[12.5px] font-medium transition-colors duration-200",
                  selected
                    ? "text-foreground"
                    : "text-fg-faint hover:text-fg-muted",
                )}
              >
                {item.label}
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-x-0 bottom-0 h-[2px] origin-left rounded-full bg-brand transition-transform duration-200 ease-out",
                    selected ? "scale-x-100" : "scale-x-0",
                  )}
                />
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-8 border-y border-[hsl(var(--card-divider))] py-8 md:mt-10 md:py-10">
        <AnimatePresence mode="wait" initial={false}>
          {mode === "stack" ? (
            <StackView
              key="stack"
              activeTool={activeTool}
              onSelectTool={setActiveTool}
              reduceMotion={reduceMotion}
            />
          ) : (
            <RockoView key="waitimo" reduceMotion={reduceMotion} />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
