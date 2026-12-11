import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { WaitlistConfig, WaitlistField } from "@shared/waitlist";
import { cn } from "@/lib/utils";
import {
  fillTextTokens,
  WaitlistFields,
  wlHeadingStyle,
  type WaitlistFormApi,
} from "./shared";

export type WaitlistFlowFallbackCopy = {
  eyebrow?: string;
  title?: string;
  body?: string;
};

/**
 * Visitor-facing multi-page signup flow. Each page renders its own copy and
 * questions, validates on Next, and the last page submits the whole form.
 * Templates decide when a flow is active; this component only renders it.
 */
export function WaitlistFlow({
  config,
  form,
  count,
  variant,
  align = "left",
  disabled,
  fallbackCopy,
  fallbackNote,
  previewPageId,
}: {
  config: WaitlistConfig;
  form: WaitlistFormApi;
  count: number;
  variant: "classic" | "launch" | "focus";
  align?: "left" | "center";
  disabled?: boolean;
  /** Copy shown when a page has no copy of its own (Classic hero). */
  fallbackCopy?: WaitlistFlowFallbackCopy;
  /** Small print shown under the buttons when the page has none. */
  fallbackNote?: string;
  /** Editor preview: jump to this page when it changes. */
  previewPageId?: string;
}) {
  const pages = config.flow.pages;
  const [step, setStep] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRenderRef = useRef(true);

  const fieldsByKey = useMemo(() => {
    const map = new Map<string, WaitlistField>();
    for (const field of config.form.fields) map.set(field.key, field);
    return map;
  }, [config.form.fields]);

  const page = pages[Math.min(step, Math.max(0, pages.length - 1))];
  const isLast = step >= pages.length - 1;
  const pageFields = useMemo(
    () =>
      (page?.fieldKeys ?? [])
        .map((key) => fieldsByKey.get(key))
        .filter((field): field is WaitlistField => Boolean(field)),
    [fieldsByKey, page],
  );

  // A shortened flow (editor preview or a config change) must never leave the
  // visitor on a page that no longer exists.
  useEffect(() => {
    setStep((current) => Math.min(current, Math.max(0, pages.length - 1)));
  }, [pages.length]);

  // The editor owns the page selection in preview, so selecting a page in the
  // panel shows that page in the canvas.
  useEffect(() => {
    if (!previewPageId) return;
    const index = pages.findIndex((entry) => entry.id === previewPageId);
    if (index >= 0) setStep(index);
  }, [previewPageId, pages]);

  // Server-side errors arrive after submit. Move to the first page that owns
  // an invalid field, in page order, so the visitor can fix it in place.
  useEffect(() => {
    const invalid = Object.keys(form.errors).filter((key) => form.errors[key]);
    if (invalid.length === 0) return;
    const target = pages.findIndex((entry) =>
      entry.fieldKeys.some((key) => invalid.includes(key)),
    );
    if (target >= 0 && target !== step) setStep(target);
  }, [form.errors, pages, step]);

  useEffect(() => {
    const invalid = pageFields.find((field) => form.errors[field.key]);
    if (!invalid) return;
    const group = containerRef.current?.querySelector<HTMLElement>(
      `[data-wl-field="${invalid.key}"]`,
    );
    const focusable = group?.querySelector<HTMLElement>("input, textarea, select, button");
    focusable?.focus();
  }, [form.errors, pageFields]);

  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    headingRef.current?.focus();
    if (!headingRef.current) containerRef.current?.focus();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    containerRef.current?.scrollIntoView({
      block: "nearest",
      behavior: reduced ? "auto" : "smooth",
    });
  }, [step]);

  if (!page) return null;

  const copyIsEmpty = !page.eyebrow && !page.title && !page.body;
  const eyebrow = copyIsEmpty ? fallbackCopy?.eyebrow ?? "" : page.eyebrow;
  const title = copyIsEmpty ? fallbackCopy?.title ?? "" : page.title;
  const body = copyIsEmpty ? fallbackCopy?.body ?? "" : page.body;
  const note = page.note || (isLast ? fallbackNote ?? "" : "");
  const ctaLabel = isLast
    ? page.ctaLabel || config.content.ctaLabel
    : page.ctaLabel || "Next";
  const canBack = config.flow.backButton && step > 0 && !form.pending;
  const canSkip = Boolean(page.optional) && !isLast && !form.pending;
  const showProgress = config.flow.progress !== "none" && pages.length > 1;
  const progressPct = ((step + 1) / pages.length) * 100;

  const focusFirstInvalid = (errors: Record<string, string>) => {
    const first = pageFields.find((field) => errors[field.key]);
    if (!first) return;
    const group = containerRef.current?.querySelector<HTMLElement>(
      `[data-wl-field="${first.key}"]`,
    );
    const focusable = group?.querySelector<HTMLElement>("input, textarea, select, button");
    focusable?.focus();
  };

  const advance = () => {
    setStep((current) => Math.min(current + 1, pages.length - 1));
  };

  const next = () => {
    if (disabled || form.pending) return;
    if (pageFields.length > 0) {
      const nextErrors = form.validateFields(pageFields.map((field) => field.key));
      if (Object.keys(nextErrors).length > 0) {
        focusFirstInvalid(nextErrors);
        return;
      }
    }
    if (isLast) {
      form.submit();
      return;
    }
    advance();
  };

  const back = () => {
    if (!canBack) return;
    setStep((current) => Math.max(0, current - 1));
  };

  const skip = () => {
    if (!canSkip) return;
    advance();
  };

  return (
    <div ref={containerRef} className="wl-flow w-full outline-none" tabIndex={-1}>
      {showProgress && (
        <div className="wl-flow-progress mb-5" aria-live="polite">
          <div
            className={cn(
              "wl-flow-progress-label flex items-center justify-between text-[11.5px] font-medium",
              align === "center" && "justify-center",
            )}
          >
            <span>
              Step {step + 1} of {pages.length}
            </span>
          </div>
          {config.flow.progress === "bar" && (
            <div className="wl-flow-progress-track mt-2 h-1 overflow-hidden rounded-full">
              <div
                className="wl-flow-progress-fill h-full rounded-full transition-[width] duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      <div key={page.id} className="wl-rise">
        <div className={cn(align === "center" && "text-center")}>
          {eyebrow && (
            <p className="wl-flow-eyebrow text-[12px] font-medium">
              {eyebrow}
            </p>
          )}
          {title && (
            <h2
              ref={headingRef}
              tabIndex={-1}
              className={cn(
                "outline-none",
                eyebrow && "mt-2",
                variant === "focus"
                  ? "text-[30px] leading-[1.12] tracking-[-0.03em] text-balance sm:text-[38px] md:text-[44px]"
                  : variant === "classic"
                    ? "text-[24px] leading-[1.2] tracking-[-0.015em] text-balance sm:text-[27px]"
                    : "text-[21px] leading-[1.25] tracking-[-0.015em] text-balance",
              )}
              style={wlHeadingStyle}
            >
              {fillTextTokens(title, config, count)}
            </h2>
          )}
          {body && (
            <p
              className={cn(
                "wl-flow-body mt-3 text-[14px] leading-[1.7] text-pretty",
                align === "left" && "max-w-[52ch]",
              )}
            >
              {fillTextTokens(body, config, count)}
            </p>
          )}
          {page.imageUrl && (
            <img
              src={page.imageUrl}
              alt=""
              loading="lazy"
              className="mt-5 max-h-[220px] w-full rounded-[12px] object-cover"
            />
          )}
        </div>

        <div className="mt-6">
          {pageFields.length > 0 ? (
            <WaitlistFields
              config={config}
              form={form}
              variant={variant}
              layout="stacked"
              disabled={disabled}
              fields={pageFields}
              onSubmit={(event) => {
                event?.preventDefault();
                next();
              }}
              submitLabel={ctaLabel}
            />
          ) : (
            <>
              <button
                type="button"
                data-wl-color="button"
                className={`wl-btn wl-btn-${variant} mt-1 w-full disabled:cursor-not-allowed disabled:opacity-70`}
                disabled={disabled || form.pending}
                onClick={next}
              >
                {form.pending ? "Joining…" : fillTextTokens(ctaLabel, config, count)}
              </button>
              {form.formError && <p className="wl-error mt-2">{form.formError}</p>}
            </>
          )}
        </div>

        {note && (
          <p
            className="wl-flow-note mt-3 text-[12.5px] leading-relaxed"
            style={{ textAlign: align }}
          >
            {fillTextTokens(note, config, count)}
          </p>
        )}

        {(canBack || canSkip) && (
          <div className="mt-3 flex items-center justify-between gap-3 text-[12.5px]">
            {canBack ? (
              <button
                type="button"
                onClick={back}
                className="wl-copy inline-flex items-center gap-1"
              >
                <ArrowLeft size={12} strokeWidth={2} />
                Back
              </button>
            ) : (
              <span />
            )}
            {canSkip ? (
              <button type="button" onClick={skip} className="wl-copy">
                Skip
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
