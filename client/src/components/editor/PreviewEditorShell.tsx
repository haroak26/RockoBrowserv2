import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Eye, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type PreviewEditorTool = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Draw a hairline separator before this tool, separating it from the rest. */
  divider?: boolean;
};

const TOOLBAR_STYLE = {
  "--toolbar-radius": "12px",
  "--toolbar-padding": "4px",
  "--toolbar-inner-radius": "calc(var(--toolbar-radius) - var(--toolbar-padding))",
} as CSSProperties;

/**
 * Full-page live preview with the app navigation still visible. Editing tools
 * live in a floating bar at the bottom of the preview. Each tool opens a
 * right-hand panel on desktop; on mobile the panel takes the whole screen and
 * the toolbar stays docked, with a Preview tab to return. A tool listed in
 * `fullPageTool` gets the full editor canvas instead of the narrow panel.
 */
export function PreviewEditorShell({
  preview,
  tools,
  activeTool,
  activeToolId,
  onSelectTool,
  onCloseTool,
  closeOnPreviewClick = false,
  panel,
  footer,
  fullPageTool,
  fullPageTools,
  headerAction,
}: {
  preview: ReactNode;
  tools: PreviewEditorTool[];
  activeTool: string | null;
  /** Toolbar id to highlight when the open panel is a child of a tool. */
  activeToolId?: string;
  onSelectTool: (id: string) => void;
  onCloseTool: () => void;
  /** Clicking the preview closes the panel, used when there is nothing unsaved. */
  closeOnPreviewClick?: boolean;
  panel?: ReactNode;
  footer?: ReactNode;
  /** Render this tool's panel as a full page while keeping the toolbar. */
  fullPageTool?: string;
  /** Render any of these tools as full pages. */
  fullPageTools?: string[];
  /** Always-visible primary action in the preview header. */
  headerAction?: ReactNode;
}) {
  const fullPageIds = fullPageTools ?? (fullPageTool ? [fullPageTool] : []);
  const fullPageOpen = Boolean(activeTool && fullPageIds.includes(activeTool));
  const panelOpen = Boolean(activeTool) && !fullPageOpen;
  const highlightedTool = activeToolId ?? activeTool;
  useEffect(() => {
    if (!activeTool) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseTool();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTool, onCloseTool]);

  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  const [slideReady, setSlideReady] = useState(false);

  const measure = useCallback(() => {
    const item = itemRefs.current[highlightedTool ?? "__preview"];
    if (!item || item.offsetWidth === 0) {
      setIndicator(null);
      return;
    }
    const next = { left: item.offsetLeft, width: item.offsetWidth };
    setIndicator((prev) =>
      prev && prev.left === next.left && prev.width === next.width ? prev : next,
    );
  }, [highlightedTool]);

  // Position before paint so the pill never flashes at the left edge, then
  // enable the slide so later selections animate from the current tab.
  useLayoutEffect(() => {
    measure();
    const frame = requestAnimationFrame(() => setSlideReady(true));
    return () => cancelAnimationFrame(frame);
  }, [measure]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-page">
      {/* Desktop shrinks the preview beside the panel; mobile slides the panel over it. */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {headerAction && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-end p-3 sm:p-4">
            <div className="pointer-events-auto rounded-full border border-border bg-card p-1 shadow-floating">
              {headerAction}
            </div>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-hidden md:p-4">
          <div
            className="h-full overflow-y-auto bg-background md:rounded-[12px] md:border md:border-[hsl(var(--border))]"
            onClick={activeTool && closeOnPreviewClick ? onCloseTool : undefined}
          >
            {preview}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {fullPageOpen && panel ? (
            <motion.div
              key="full-page-tool"
              initial={{ opacity: 0, x: 32 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 32 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 z-[35] overflow-y-auto bg-page"
            >
              <div className="mx-auto w-full max-w-3xl px-4 pb-28 pt-6 sm:px-6 md:pb-32">
                {panel}
                {footer && (
                  <div className="sticky bottom-24 z-10 mt-6 flex justify-end rounded-[12px] bg-page/95 p-1.5 backdrop-blur">
                    {footer}
                  </div>
                )}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <div className="pointer-events-none absolute inset-x-0 bottom-6 z-40 flex justify-center px-3">
          <div
            ref={listRef}
            style={TOOLBAR_STYLE}
            className="pointer-events-auto relative flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[var(--toolbar-radius)] border border-border bg-card p-[var(--toolbar-padding)] shadow-floating scrollbar-none"
          >
            {indicator && (
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-y-[var(--toolbar-padding)] rounded-[var(--toolbar-inner-radius)] bg-brand/10 dark:bg-brand/15",
                  slideReady &&
                    "transition-[left,width] duration-200 ease-out motion-reduce:transition-none",
                )}
                style={{ left: indicator.left, width: indicator.width }}
              />
            )}
            <button
              ref={(node) => {
                itemRefs.current.__preview = node;
              }}
              type="button"
              onClick={onCloseTool}
              aria-pressed={!activeTool}
              aria-label="Preview"
              title="Preview"
              className={cn(
                "relative z-10 inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--toolbar-inner-radius)] bg-transparent px-2.5 text-[12px] font-medium",
                !activeTool
                  ? "text-brand"
                  : "text-fg-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <Eye size={13} strokeWidth={2} />
              <span className="max-md:hidden">Preview</span>
            </button>
            <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />
            {tools.map((tool) => {
              const Icon = tool.icon;
              const active = tool.id === highlightedTool;
              return (
                <Fragment key={tool.id}>
                  {tool.divider && (
                    <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />
                  )}
                  <button
                    key={tool.id}
                  ref={(node) => {
                    itemRefs.current[tool.id] = node;
                  }}
                  type="button"
                  onClick={() => (tool.id === activeTool ? onCloseTool() : onSelectTool(tool.id))}
                  aria-pressed={active}
                  aria-label={tool.label}
                  title={tool.label}
                  className={cn(
                    "relative z-10 inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--toolbar-inner-radius)] bg-transparent px-2.5 text-[12px] font-medium",
                    active
                      ? "text-brand"
                      : "text-fg-muted hover:bg-surface-hover hover:text-foreground",
                  )}
                >
                  <Icon size={13} strokeWidth={2} />
                  <span className={tool.id === "publish" ? undefined : "max-md:hidden"}>
                    {tool.label}
                  </span>
                  </button>
                </Fragment>
              );
            })}
          </div>
        </div>
      </div>

      <aside
        className={cn(
          "absolute inset-0 z-30 flex min-h-0 w-full flex-col overflow-hidden bg-background transition-transform duration-200 ease-out motion-reduce:transition-none",
          "md:static md:inset-auto md:z-auto md:h-auto md:w-0 md:translate-x-0 md:border-l-0 md:transition-[width]",
          panelOpen
            ? "translate-x-0 md:border-l md:w-[340px] lg:w-[380px] xl:w-[420px]"
            : "pointer-events-none translate-x-full",
        )}
      >
        <div
          key={panelOpen ? activeTool : "closed"}
          className="flex h-full w-full shrink-0 animate-in flex-col fade-in-0 duration-150 max-md:pb-20 md:w-[340px] md:pb-0 lg:w-[380px] xl:w-[420px]"
        >
          {panelOpen && (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-4 md:pt-5">{panel}</div>
              {footer && (
                <div className="shrink-0 border-t border-[hsl(var(--sidebar-hairline))] px-4 py-3">
                  {footer}
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
