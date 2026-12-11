import React from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";

/* ──────────────────────────────────────────────────────────────────────────
   Inline helpers
   ────────────────────────────────────────────────────────────────────────── */

type DivProps = React.HTMLAttributes<HTMLDivElement>;

/* ──────────────────────────────────────────────────────────────────────────
   1) IN-APP PAGE SHELL
   Every dashboard/app page renders inside <AppLayout>; then the body is:
     <AppPage>
       <AppTopbar title="Open Tickets" actions={...} />
       <AppBody>  (or <AppBodyPadded>)
         ...content
       </AppBody>
     </AppPage>
   ────────────────────────────────────────────────────────────────────────── */

export function AppPage({ className, ...props }: DivProps) {
  return (
    <div
      {...props}
      className={cn("flex h-full min-h-0 flex-col bg-page", className)}
    />
  );
}

export interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ElementType;
  iconColor?: string;
  actions?: React.ReactNode;
  leading?: React.ReactNode;
  className?: string;
}

/**
 * Unified page header, the single header bar for every in-app page.
 *
 * Layout:
 *   [Menu] │ [Title]                          [actions]
 *
 * On mobile the menu button slides to the left with a floating vertical divider.
 * All authenticated app pages use this one component.
 */
export function PageHeader({ title, subtitle, icon: Icon, iconColor, actions, leading, className }: PageHeaderProps) {
  return (
    <header className={cn("lds-app-topbar", className)}>
      <div className="lds-app-topbar-row">
        <div className="flex min-w-0 items-center">
          <div className="flex min-w-0 items-center gap-2 flex-1">
            {leading}
            <span className="lds-app-title truncate">{title}</span>
            {subtitle && (
              <span className="text-[12.5px] text-fg-subtle truncate">{subtitle}</span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
        </div>
      </div>
      <div className="lds-app-topbar-divider" />
    </header>
  );
}

/** @deprecated, use PageHeader instead. Kept for backward compatibility. */
export const AppTopbar = PageHeader;

/** Scrollable body for an in-app page. No inner padding, use <AppBodyPadded> for the default padded layout. */
export function AppBody({ className, ...props }: DivProps) {
  return (
    <div
      {...props}
      className={cn("flex-1 min-h-0 overflow-y-auto overflow-x-hidden", className)}
    />
  );
}

/** Default padded body: 16/24px padding on mobile, 24/32px on desktop, centred 1060px max width. */
export function AppBodyPadded({ className, children, ...props }: DivProps) {
  return (
    <AppBody {...props} className={className}>
      <div className="mx-auto w-full max-w-[1060px] px-4 py-6 sm:px-6 sm:py-8 md:px-8 md:py-8">
        {children}
      </div>
    </AppBody>
  );
}

/** Narrow 720px body, used for settings and text-heavy pages. */
export function AppBodyNarrow({ className, children, ...props }: DivProps) {
  return (
    <AppBody {...props} className={className}>
      <div className="mx-auto w-full max-w-[720px] px-4 py-5 sm:px-6 sm:py-6 md:px-8 md:py-8">
        {children}
      </div>
    </AppBody>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   1.5) CONTENT PANEL, bordered container used by every in-app page
   Every page should render inside <AppPage>, then wrap content in:
     <ContentPanel header={<PageHeader ... />}>
       ...content...
     </ContentPanel>
   For two-panel layouts (inbox, etc.):
     <ContentPanel.SplitPanels
       left={<LeftPanel />}
       right={<RightPanel />}
     />
   ────────────────────────────────────────────────────────────────────────── */

export interface ContentPanelProps {
  header?: React.ReactNode;
  title?: string;
  actions?: React.ReactNode;
  maxWidth?: "narrow" | "wide" | "full";
  className?: string;
  children?: React.ReactNode;
}

export function ContentPanel({ header, title, actions, maxWidth = "full", className, children }: ContentPanelProps) {
  return (
    <div className="flex flex-1 min-h-0">
      <div className={cn("flex-1 min-w-0 bg-background border-x border-t border-border rounded-tl-[16px] flex flex-col overflow-hidden", className)}>
        {header ?? (title ? (
          <div className="flex items-center justify-between px-4 md:pt-1 md:pb-1.5 border-b border-border shrink-0 md:min-h-[32px] max-md:min-h-[52px]">
            <span className="text-[14px] font-medium text-foreground">{title}</span>
            {actions && <div className="flex items-center gap-0.5 shrink-0">{actions}</div>}
          </div>
        ) : null)}
        <div className={cn(
          "flex-1 min-h-0 overflow-y-auto overflow-x-hidden mx-auto w-full",
          maxWidth === "narrow" && "max-w-[720px] px-4 py-5 sm:px-6 sm:py-6 md:px-8 md:py-8",
          maxWidth === "wide" && "max-w-[1060px] px-4 py-5 sm:px-6 sm:py-6 md:px-8 md:py-8",
          maxWidth === "full" && "p-0",
        )}>
          {children}
        </div>
      </div>
    </div>
  );
}

export interface SplitContentPanelsProps {
  left: React.ReactNode;
  right: React.ReactNode;
  leftSize?: number;
  rightSize?: number;
  className?: string;
}

export function SplitContentPanels({ left, right, leftSize = 30, rightSize = 70, className }: SplitContentPanelsProps) {
  return (
    <div className={cn("flex flex-1 min-h-0 md:overflow-hidden overflow-x-auto", className)}>
      <div className={cn("w-[300px] shrink-0 bg-background border border-border rounded-tl-[16px] flex-col overflow-hidden")}
      >
        {left}
      </div>
      <div className={cn("flex-1 min-w-0 bg-background flex-col overflow-hidden border-t border-border")}
      >
        {right}
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   2) MODAL CARD, the one popup design used across the app.
   Header (title + description), scrollable body, optional right-aligned footer.
   ────────────────────────────────────────────────────────────────────────── */

export type ModalCardSize = "sm" | "md" | "lg";

const MODAL_WIDTH: Record<ModalCardSize, string> = {
  sm: "max-w-[380px]",
  md: "max-w-[440px]",
  lg: "max-w-[560px]",
};

const MODAL_FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ModalCard({
  open,
  onClose,
  title,
  description,
  footer,
  children,
  size = "md",
  className,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
  size?: ModalCardSize;
  className?: string;
}) {
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const titleId = React.useId();

  // Escape closes; Tab is trapped inside the dialog so focus can never walk
  // into the page behind the invisible backdrop.
  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE));
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (active === first || !active || !panel.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !active || !panel.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Lock the page behind the dialog and remember what had focus, so closing
  // restores the user to the control they opened the dialog from.
  React.useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const panel = panelRef.current;
    const target =
      panel?.querySelector<HTMLElement>("[data-autofocus]") ??
      panel?.querySelector<HTMLElement>(MODAL_FOCUSABLE) ??
      panel;
    const frame = target ? window.requestAnimationFrame(() => target.focus()) : null;
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      document.body.style.overflow = bodyOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  // Render at the document root: the editors mount their dialogs inside
  // transformed panels, and a transformed ancestor turns `fixed` into a tiny
  // box the width of that panel instead of a centred, full-viewport dialog.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title !== undefined ? titleId : undefined}
    >
      <div
        className="absolute inset-0 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          // The bottom-right corner opens up to give the pill button in the
          // footer an even gap to the modal edge.
          "relative flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-[16px] rounded-br-[28px] border border-border bg-background shadow-floating focus:outline-none",
          MODAL_WIDTH[size],
          className,
        )}
      >
        {title !== undefined && (
          <div className="px-4 pb-1 pt-4">
            <h2
              id={titleId}
              className="font-sans text-[15px] font-medium leading-tight text-foreground"
            >
              {title}
            </h2>
            {description !== undefined && (
              <p className="mt-1 text-[12.5px] font-[450] leading-snug text-fg-warm">
                {description}
              </p>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">{children}</div>
        {footer !== undefined && (
          <div className="flex items-center justify-end gap-2 px-4 pb-4 pt-1 [&_button]:rounded-full">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   3) PAGE HEADING (inside AppBodyPadded)
   ────────────────────────────────────────────────────────────────────────── */

export interface PageHeadingProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeading({ title, description, actions, className }: PageHeadingProps) {
  return (
    <div className={cn("flex items-start justify-between gap-6 pb-7 mb-6 border-b border-[hsl(var(--border))]", className)}>
      <div className="min-w-0 flex-1">
        <h1 className="lds-page-title">{title}</h1>
        {description && (
          <p className="mt-2 text-[13px] text-fg-muted font-medium leading-[1.6]">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   4) SECTION
   ────────────────────────────────────────────────────────────────────────── */

export interface SectionProps {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}

/** Horizontal section block with optional title/description + actions. */
export function Section({ title, description, actions, className, children }: SectionProps) {
  return (
    <section className={cn("py-8 first:pt-0 border-b border-[hsl(var(--border))] last:border-b-0", className)}>
      {(title || description || actions) && (
        <header className="flex items-start justify-between gap-6 pb-5">
          <div className="min-w-0">
            {title && <h2 className="lds-section-title">{title}</h2>}
            {description && (
              <p className="mt-1.5 text-[13px] text-fg-muted font-medium leading-[1.6]">{description}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   4.1) LIST SECTION, a section header for grouped rows ("Today", "Yesterday")
   ────────────────────────────────────────────────────────────────────────── */

export interface ListSectionProps {
  label: string;
  className?: string;
}

