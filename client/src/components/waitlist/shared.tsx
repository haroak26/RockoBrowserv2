import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { workspaceSiteWaitlistUrl } from "@shared/public-urls";
import { defaultAvatarUrl } from "@shared/avatar";
import { PoweredByRocko } from "@/components/PoweredByRocko";
import { contrastTextFor, watermarkTextFor, WAITLIST_FONT_META, type WaitlistConfig, type WaitlistConfirmCommunityResult, type WaitlistField } from "@shared/waitlist";

/**
 * Shared runtime for every waitlist template: theme variables, copy token
 * substitution, validation and submission. Templates stay purely visual.
 */

export type SubmitResult = {
  ok: true;
  /** Present once the email is confirmed; omitted while awaiting confirmation. */
  position?: number;
  referralCode?: string;
  referralUrl?: string;
  subscriberCount: number;
  duplicate?: boolean;
  message?: string;
  /** True when the signup needs email confirmation before a position exists. */
  pending?: boolean;
  /** Address the verification code was sent to. */
  email?: string;
  /** Community outcome after OTP verification (approved or pending). */
  community?: WaitlistConfirmCommunityResult;
  alreadyConfirmed?: boolean;
  /** The email already owns a member account for this workspace. */
  memberExists?: boolean;
  /** Member sign-in page for an existing workspace account. */
  signInUrl?: string;
};

export type WaitlistFormApi = {
  values: Record<string, string>;
  setValue: (key: string, value: string) => void;
  errors: Record<string, string>;
  formError: string | null;
  pending: boolean;
  result: SubmitResult | null;
  submit: (event?: React.FormEvent) => void;
  submitValues: (values: Record<string, string>) => void;
  /** Validates only the given field keys, sets their errors and returns them. */
  validateFields: (keys: string[]) => Record<string, string>;
  /** Verifies the six-digit code and replaces `result` with the final state. */
  verifyCode: (code: string) => Promise<void>;
  /** Re-issues the verification code for the address in `result`. */
  resendCode: () => Promise<{ emailSent?: boolean; reason?: string }>;
};

export function formatCount(n: number): string {
  if (n >= 10000) return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 0 }).format(n);
  if (n >= 1000) return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
  return String(n);
}

export function formatPosition(n: number): string {
  return `#${new Intl.NumberFormat("en").format(n)}`;
}

/** Existing workspace members get a direct route to the member sign-in. */
export function MemberExistsAction({
  signInUrl,
  variant,
}: {
  signInUrl?: string;
  variant: "classic" | "launch" | "focus" | "plain";
}) {
  if (!signInUrl) return null;
  return (
    <a
      href={signInUrl}
      className={`wl-btn wl-btn-${variant} mx-auto mt-4 inline-flex items-center justify-center no-underline`}
    >
      Sign in
    </a>
  );
}

const TOKEN_PATTERNS: Array<[RegExp, (config: WaitlistConfig, count: number) => string]> = [
  [/\{\{\s*brand_name\s*\}\}/g, (c) => c.brand.name],
  [/\{\{\s*headline\s*\}\}/g, (c) => c.content.headline],
  [/\{\{\s*subheadline\s*\}\}/g, (c) => c.content.subheadline],
  [/\{\{\s*eyebrow\s*\}\}/g, (c) => c.content.eyebrow],
  [/\{\{\s*cta_label\s*\}\}/g, (c) => c.content.ctaLabel],
  [/\{\{\s*note\s*\}\}/g, (c) => c.content.note],
  [/\{\{\s*subscriber_count\s*\}\}/g, (_c, count) => formatCount(count)],
  [/\{\{\s*year\s*\}\}/g, () => String(new Date().getFullYear())],
];

/** Replaces copy tokens in a text string (headline, sub, notes...). */
export function fillTextTokens(text: string, config: WaitlistConfig, count: number): string {
  let output = text;
  for (const [pattern, read] of TOKEN_PATTERNS) {
    output = output.replace(pattern, () => read(config, count));
  }
  return output;
}

function hexChannels(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const n = parseInt(full.slice(0, 6) || "000000", 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexChannels(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function mixHex(hex: string, target: [number, number, number], weight: number): string {
  const [r, g, b] = hexChannels(hex);
  const blend = (channel: number, other: number) => Math.round(channel + (other - channel) * weight);
  const toHex = (value: number) => value.toString(16).padStart(2, "0");
  return `#${toHex(blend(r, target[0]))}${toHex(blend(g, target[1]))}${toHex(blend(b, target[2]))}`;
}

const FALLBACK_FONT_STACK = '"Inter", ui-sans-serif, system-ui, sans-serif';

const HEADING_WEIGHTS: Record<WaitlistConfig["brand"]["headingWeight"], number> = {
  medium: 500,
  semibold: 600,
};

const RADII: Record<WaitlistConfig["brand"]["radius"], { control: number; card: number }> = {
  sharp: { control: 0, card: 0 },
  soft: { control: 8, card: 12 },
  round: { control: 999, card: 20 },
};

/** Heading font + weight come from user settings, not template classes. */
export const wlHeadingStyle = {
  fontFamily: "var(--wl-font)",
  fontWeight: "var(--wl-heading-weight)",
} as React.CSSProperties;

/** Small headings (cards, questions) stay medium so they never read thin. */
export const wlSubheadingStyle = {
  fontFamily: "var(--wl-font)",
  fontWeight: 500,
} as React.CSSProperties;

export const wlCardStyle = {
  borderRadius: "var(--wl-radius-card)",
} as React.CSSProperties;

/**
 * Palette mirrors the marketing site: white page, charcoal ink, thin
 * neutral borders and the configured accent used sparingly. Variable names are
 * unchanged because the custom template and user stylesheets read them.
 */
export function waitlistThemeVars(config: WaitlistConfig): React.CSSProperties {
  const dark = config.brand.theme === "dark";
  const accent = /^#[0-9a-f]{6}$/i.test(config.brand.accent) ? config.brand.accent : "#2E933C";
  const background =
    config.brand.background && /^#[0-9a-f]{6}$/i.test(config.brand.background)
      ? config.brand.background
      : null;
  const customColors = config.brand.colors ?? {};
  const button =
    customColors.button && /^#[0-9a-f]{6}$/i.test(customColors.button)
      ? customColors.button
      : config.brand.button && /^#[0-9a-f]{6}$/i.test(config.brand.button)
        ? config.brand.button
        : accent;
  const radius = RADII[config.brand.radius] ?? RADII.soft;
  const headingFont = WAITLIST_FONT_META[config.brand.font]?.stack ?? FALLBACK_FONT_STACK;
  const bodyFont = WAITLIST_FONT_META[config.brand.bodyFont]?.stack ?? headingFont;
  const customColorVars = Object.fromEntries(
    Object.entries(customColors).flatMap(([target, value]) =>
      value && /^#[0-9a-f]{6}$/i.test(value) ? [[`--wl-c-${target}`, value]] : [],
    ),
  ) as React.CSSProperties;
  return {
    ...customColorVars,
    "--wl-font": headingFont,
    "--wl-body-font": bodyFont,
    "--wl-heading-weight": HEADING_WEIGHTS[config.brand.headingWeight] ?? HEADING_WEIGHTS.medium,
    "--wl-radius-control": `${radius.control}px`,
    "--wl-radius-card": `${radius.card}px`,
    "--wl-bg": dark ? "#0c0d10" : "#ffffff",
    "--wl-hero-bg": background ?? accent,
    "--wl-fg": dark ? "#f2f3f5" : "#1f1f1f",
    "--wl-muted": dark ? "#a3a6ae" : "#74767f",
    "--wl-faint": dark ? "#7c7f88" : "#8b909b",
    "--wl-border": dark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.08)",
    "--wl-hairline": dark ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.055)",
    "--wl-surface": dark ? "#141519" : "#ffffff",
    "--wl-surface-subtle": dark ? "#191a1f" : "#f7f8fa",
    "--wl-skeleton": dark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.10)",
    "--wl-field": dark ? "#141519" : "#ffffff",
    "--wl-accent": accent,
    "--wl-accent-fg": contrastTextFor(accent),
    "--wl-accent-soft": withAlpha(accent, dark ? 0.2 : 0.1),
    "--wl-accent-line": withAlpha(accent, dark ? 0.4 : 0.3),
    "--wl-accent-strong": mixHex(accent, [0, 0, 0], 0.12),
    "--wl-btn-bg": button,
    "--wl-btn-bg-strong": mixHex(button, [0, 0, 0], 0.12),
    "--wl-btn-fg": contrastTextFor(button),
    "--wl-danger": dark ? "#f87171" : "#dc2626",
    "--wl-ink": "#16181d",
    "--wl-ink-fg": "#ffffff",
    "--wl-ink-muted": "rgba(255,255,255,0.7)",
    "--wl-ink-faint": "rgba(255,255,255,0.5)",
    "--wl-ink-border": "rgba(255,255,255,0.14)",
    "--wl-shadow-card": "0 1px 2px rgba(15,23,42,0.05)",
    "--wl-shadow-lift": "0 4px 20px -10px rgba(15,23,42,0.16)",
    colorScheme: dark ? "dark" : "light",
  } as React.CSSProperties;
}

export function useWaitlistForm(
  config: WaitlistConfig,
  slug: string,
  workspaceSlug: string,
  preview = false,
): WaitlistFormApi {
  const fields = config.form.fields;
  const draftKey =
    !preview && config.flow.enabled ? `wl-flow:${workspaceSlug || "public"}:${slug}` : null;
  const [values, setValues] = useState<Record<string, string>>(() => {
    if (!draftKey) return {};
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as { values?: unknown };
      const stored = parsed?.values;
      if (!stored || typeof stored !== "object") return {};
      const known = new Set(fields.map((field) => field.key));
      return Object.fromEntries(
        Object.entries(stored as Record<string, unknown>).flatMap(([key, value]) =>
          known.has(key) && typeof value === "string" ? [[key, value]] : [],
        ),
      );
    } catch {
      return {};
    }
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  const setValue = useCallback((key: string, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: "" } : prev));
  }, []);

  const validate = useCallback(
    (raw: Record<string, string>, keys?: string[]) => {
      const wanted = keys ? new Set(keys) : null;
      const next: Record<string, string> = {};
      for (const field of fields) {
        if (wanted && !wanted.has(field.key)) continue;
        const value = String(raw[field.key] ?? "").trim();
        if (field.required && !value) next[field.key] = `${field.label} is required`;
        else if (value && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
          next[field.key] = "Enter a valid email address";
        else if (value && field.type === "url" && !/^https?:\/\//i.test(value))
          next[field.key] = "Enter a valid URL";
        else if (value && field.type === "select" && field.options?.length && !field.options.includes(value))
          next[field.key] = "Choose an available option";
      }
      return next;
    },
    [fields],
  );

  const validateFields = useCallback(
    (keys: string[]) => {
      const next = validate(values, keys);
      setErrors((prev) => {
        const cleared = { ...prev };
        for (const key of keys) delete cleared[key];
        return { ...cleared, ...next };
      });
      return next;
    },
    [validate, values],
  );

  // Flow answers survive an accidental refresh. The draft is local to this
  // browser, keyed per waitlist, and removed once the form has a result.
  useEffect(() => {
    if (!draftKey) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(draftKey, JSON.stringify({ values }));
      } catch {
        // Storage can be unavailable in private mode; the form still works.
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [draftKey, values]);

  useEffect(() => {
    if (!draftKey || !result) return;
    try {
      window.localStorage.removeItem(draftKey);
    } catch {
      // Ignore storage failures.
    }
  }, [draftKey, result]);

  const submitValues = useCallback(
    (raw: Record<string, string>) => {
      if (pending) return;
      const nextErrors = validate(raw);
      if (Object.keys(nextErrors).length > 0) {
        setErrors(nextErrors);
        setFormError(null);
        return;
      }
      setPending(true);
      setErrors({});
      setFormError(null);

      const finish = (payload: SubmitResult) => {
        setPending(false);
        setResult(
          payload.pending && !payload.email && raw.email
            ? { ...payload, email: raw.email.trim().toLowerCase() }
            : payload,
        );
      };

      if (preview) {
        window.setTimeout(() => {
          finish({
            ok: true,
            position: 147,
            referralCode: "preview1",
            referralUrl: `${workspaceSiteWaitlistUrl(workspaceSlug, slug)}?ref=preview1`,
            subscriberCount: 146,
          });
        }, 550);
        return;
      }

      let ref: string | null = null;
      try {
        ref = new URLSearchParams(window.location.search).get("ref");
      } catch {
        ref = null;
      }

      // Never leave the visitor stuck on "Joining…" if the request hangs.
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 20_000);

      fetch(`/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/waitlists/${encodeURIComponent(slug)}/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values: raw, ref }),
        signal: controller.signal,
      })
        .then(async (response) => {
          const json = (await response.json().catch(() => ({}))) as Partial<SubmitResult> & {
            errors?: Record<string, string>;
            message?: string;
            code?: string;
            signInUrl?: string;
          };
          if (!response.ok) {
            if (json.code === "email_in_use") {
              setErrors({});
              finish({
                ok: true,
                memberExists: true,
                signInUrl: json.signInUrl,
                message: json.message,
                subscriberCount: json.subscriberCount ?? 0,
              });
              setPending(false);
              return;
            }
            setErrors(json.errors ?? {});
            setFormError(json.message ?? "Something went wrong. Please try again.");
            setPending(false);
            return;
          }
          finish({ ok: true, ...(json as Omit<SubmitResult, "ok">) });
        })
        .catch(() => {
          setFormError("Network error. Please try again.");
          setPending(false);
        })
        .finally(() => window.clearTimeout(timeout));
    },
    [pending, preview, slug, workspaceSlug, validate],
  );

  const verifyCode = useCallback(
    async (code: string) => {
      const email = result?.email?.trim().toLowerCase();
      if (!email) throw new Error("Submit the form again to get a new code");
      const response = await fetch(
        `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/waitlists/${encodeURIComponent(slug)}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, code }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown> & {
        message?: string;
      };
      if (!response.ok) {
        throw new Error(data.message || "That code doesn't match. Try again.");
      }
      setResult({
        ok: true,
        email,
        position: Number(data.position ?? 0) || undefined,
        referralCode: typeof data.referralCode === "string" ? data.referralCode : undefined,
        referralUrl: typeof data.referralUrl === "string" ? data.referralUrl : undefined,
        subscriberCount: Number(data.subscriberCount ?? 0),
        community: (data.community ?? undefined) as WaitlistConfirmCommunityResult | undefined,
        alreadyConfirmed: Boolean(data.alreadyConfirmed),
      });
    },
    [result?.email, slug, workspaceSlug],
  );

  const resendCode = useCallback(async () => {
    const email = result?.email?.trim().toLowerCase();
    if (!email) throw new Error("Submit the form again to get a new code");
    const response = await fetch(
      `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/waitlists/${encodeURIComponent(slug)}/verify/resend`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      },
    );
    const data = (await response.json().catch(() => ({}))) as {
      emailSent?: boolean;
      reason?: string;
      message?: string;
    };
    if (!response.ok) throw new Error(data.message || "Couldn't send a new code");
    return { emailSent: data.emailSent, reason: data.reason };
  }, [result?.email, slug, workspaceSlug]);

  const submit = useCallback(
    (event?: React.FormEvent) => {
      event?.preventDefault();
      submitValues(values);
    },
    [submitValues, values],
  );

  return useMemo(
    () => ({
      values,
      setValue,
      errors,
      formError,
      pending,
      result,
      submit,
      submitValues,
      validateFields,
      verifyCode,
      resendCode,
    }),
    [
      values,
      setValue,
      errors,
      formError,
      pending,
      result,
      submit,
      submitValues,
      validateFields,
      verifyCode,
      resendCode,
    ],
  );
}

/* ── Referral link ──────────────────────────────────────────────────────── */

export function ReferralLink({
  url,
  variant,
  className,
}: {
  url: string;
  variant: FieldVariant;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const label = copied ? "Copied" : "Copy link";

  if (variant === "launch") {
    return (
      <div className={cn("flex flex-col gap-2", className)}>
        <span
          className="max-w-full truncate font-mono text-[12.5px]"
          style={{ color: "var(--wl-muted)" }}
        >
          {url}
        </span>
        <button
          type="button"
          onClick={copy}
          className="wl-copy self-start"
          style={copied ? { color: "var(--wl-accent)" } : undefined}
        >
          {label}
        </button>
      </div>
    );
  }

  return (
    <div className={cn("wl-copy-row", className)}>
      <span className="wl-copy-url">{url}</span>
      <button
        type="button"
        onClick={copy}
        className="wl-copy"
        style={copied ? { color: "var(--wl-accent)" } : undefined}
      >
        <Copy size={12} strokeWidth={1.75} />
        {label}
      </button>
    </div>
  );
}

/* ── Brand mark ─────────────────────────────────────────────────────────── */

export function BrandMark({
  config,
  className,
  size = 22,
}: {
  config: WaitlistConfig;
  className?: string;
  size?: number;
}) {
  const { logoUrl, name } = config.brand;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [logoUrl]);
  if (logoUrl && !broken) {
    return (
      <img
        src={logoUrl}
        alt={name || "Logo"}
        className={className}
        onError={() => setBroken(true)}
        style={{ height: size, width: "auto", maxWidth: 180, objectFit: "contain" }}
      />
    );
  }
  return (
    <span className={cn("wl-wordmark", className)} style={{ fontSize: Math.max(15, size - 6) }}>
      {name || "Your product"}
    </span>
  );
}

/* ── Built with Rocko ─────────────────────────────────────────────────── */

/**
 * Footer attribution lockup: the wordmark's mark in grey, then the name set
 * like the landing header. `light` is for accent backgrounds (Classic's
 * hero-only layout), where the mark has to read lighter than the page.
 */
export function BuiltWithRocko({
  tone = "default",
  className,
  background,
}: {
  tone?: "default" | "light";
  className?: string;
  /** Actual colour behind the mark; overrides the theme tone when provided. */
  background?: string;
}) {
  const color = background
    ? watermarkTextFor(background)
    : tone === "light"
      ? "#ffffff"
      : "#111111";
  return (
    <PoweredByRocko
      tone={color === "#ffffff" ? "light" : "default"}
      className={className}
      style={{ color }}
    />
  );
}

/* ── Hero visual ────────────────────────────────────────────────────────── */

/**
 * The hero frame. Renders the configured product image when present; otherwise
 * draws a calm interface skeleton in the same geometry as the marketing site's
 * app demo, so the page still reads as a real product.
 */
export function HeroVisual({
  config,
  className,
  aspect = "16 / 10",
}: {
  config: WaitlistConfig;
  className?: string;
  aspect?: string;
}) {
  const image = config.content.heroImageUrl;
  return (
    <div
      className={cn("overflow-hidden border", className)}
      style={{
        borderRadius: "var(--wl-radius-card)",
        borderColor: "var(--wl-border)",
        background: "var(--wl-surface)",
        boxShadow: "var(--wl-shadow-lift)",
      }}
    >
      <div className="relative" style={{ aspectRatio: aspect }}>
        {image ? (
          <img
            src={image}
            alt=""
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <AppSkeleton />
        )}
      </div>
    </div>
  );
}

function SkeletonBar({
  className,
  tone = "soft",
  style,
}: {
  className?: string;
  tone?: "soft" | "brand";
  style?: React.CSSProperties;
}) {
  return (
    <span
      className={cn("block rounded-full", className)}
      style={{
        background: tone === "brand" ? "var(--wl-accent-soft)" : "var(--wl-skeleton)",
        ...style,
      }}
    />
  );
}

function AppSkeleton() {
  const bars = [46, 68, 52, 82, 60, 92, 55, 74];
  return (
    <div className="absolute inset-0 flex">
      <aside
        className="hidden w-[22%] min-w-[140px] shrink-0 flex-col border-r p-4 sm:flex"
        style={{ borderColor: "var(--wl-hairline)" }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="h-7 w-7 shrink-0"
            style={{ background: "var(--wl-accent-soft)", borderRadius: "var(--wl-radius-control)" }}
          />
          <SkeletonBar className="h-3 w-20" />
        </div>
        <div className="mt-5 flex flex-col gap-2">
          <SkeletonBar className="h-7 w-full" style={{ borderRadius: "var(--wl-radius-control)" }} />
          <SkeletonBar className="h-7 w-[88%]" style={{ borderRadius: "var(--wl-radius-control)" }} />
          <SkeletonBar className="h-7 w-[94%]" style={{ borderRadius: "var(--wl-radius-control)" }} />
        </div>
        <div className="mt-5 flex flex-col gap-2">
          <SkeletonBar className="h-7 w-[90%]" style={{ borderRadius: "var(--wl-radius-control)" }} />
          <SkeletonBar className="h-7 w-[80%]" style={{ borderRadius: "var(--wl-radius-control)" }} />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-4">
          <SkeletonBar className="h-4 w-44" />
          <span
            className="h-8 w-24 shrink-0"
            style={{ background: "var(--wl-accent-soft)", borderRadius: "var(--wl-radius-control)" }}
          />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="border p-3"
              style={{ borderColor: "var(--wl-hairline)", borderRadius: "var(--wl-radius-card)" }}
            >
              <SkeletonBar className="h-2.5 w-14" />
              <span
                className="mt-3 block h-5 w-20 rounded-[6px]"
                style={{
                  background: index === 0 ? "var(--wl-accent-soft)" : "var(--wl-skeleton)",
                }}
              />
            </div>
          ))}
        </div>
        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-2">
          <div
            className="flex min-h-0 flex-col border p-4"
            style={{ borderColor: "var(--wl-hairline)", borderRadius: "var(--wl-radius-card)" }}
          >
            <SkeletonBar className="h-3 w-24" />
            <div className="mt-4 flex min-h-0 flex-1 items-end gap-1.5">
              {bars.map((height, index) => (
                <span
                  key={index}
                  className="flex-1 rounded-[4px]"
                  style={{
                    height: `${height}%`,
                    background:
                      index === 5 ? "var(--wl-accent)" : "var(--wl-skeleton)",
                  }}
                />
              ))}
            </div>
          </div>
          <div
            className="hidden min-h-0 flex-col gap-3 border p-4 lg:flex"
            style={{ borderColor: "var(--wl-hairline)", borderRadius: "var(--wl-radius-card)" }}
          >
            <SkeletonBar className="h-3 w-28" />
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="flex items-center gap-3">
                <span
                  className="h-7 w-7 shrink-0 rounded-full"
                  style={{ background: "var(--wl-skeleton)" }}
                />
                <span className="flex-1 space-y-1.5">
                  <SkeletonBar className="h-2.5 w-2/5" />
                  <SkeletonBar className="h-2 w-4/5" />
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Social proof ───────────────────────────────────────────────────────── */

export function AvatarStack({
  count,
  members = [],
  className,
  ringColor = "#ffffff",
}: {
  count: number;
  /** Newest confirmed members; one, two or three avatars are shown. */
  members?: { name: string | null; initials: string; avatarUrl: string | null }[];
  className?: string;
  /** Ring between overlapping avatars, match the surface they sit on. */
  ringColor?: string;
}) {
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const palette = ["#7d6bc4", "#5f8fb0", "#b06a8f", "#6f8f6b", "#b08b5b", "#6b7fd7"];
  const shown = members.slice(0, 3);
  if (count <= 0 || shown.length === 0) return null;

  return (
    // Avatars stay circular with a ring in the surface colour so each one
    // tucks behind the previous, leaving a small gap between them.
    <div className={cn("rounded-surface flex -space-x-1.5", className)} aria-hidden="true">
      {shown.map((member, index) => {
        const key = `${member.name ?? member.initials}-${index}`;
        const colour = palette[index % palette.length];
        const src = member.avatarUrl || defaultAvatarUrl(member.name ?? member.initials);
        const imageVisible = !broken[key];
        return (
          <span
            key={key}
            className="relative grid h-6 w-6 place-items-center overflow-hidden rounded-full text-[9px] font-semibold leading-none"
            title={member.name ?? undefined}
            style={{
              background: colour,
              color: contrastTextFor(colour),
              boxShadow: `0 0 0 2px ${ringColor}`,
              zIndex: shown.length - index,
            }}
          >
            {imageVisible ? (
              <img
                src={src}
                alt=""
                onError={() => setBroken((prev) => ({ ...prev, [key]: true }))}
                className="h-full w-full object-cover"
              />
            ) : (
              (member.initials || "M").slice(0, 2).toUpperCase()
            )}
          </span>
        );
      })}
    </div>
  );
}

/* ── Fields ─────────────────────────────────────────────────────────────── */

type FieldVariant = "classic" | "launch" | "focus" | "plain";

/**
 * Choice field. Renders the workspace-switcher style menu instead of the
 * browser's native select so the dropdown matches the template. Corners follow
 * the template (the built-in templates use soft corners).
 */
function WaitlistSelect({
  field,
  value,
  variant,
  disabled,
  invalid,
  onChange,
}: {
  field: WaitlistField;
  value: string;
  variant: FieldVariant;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const options = field.options ?? [];
  const selected = options.includes(value) ? value : "";
  const placeholder = field.placeholder || "Select an option";

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="relative">
      <button
        type="button"
        id={`wl-${variant}-${field.key}`}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={field.label}
        aria-required={field.required ? true : undefined}
        aria-invalid={invalid ? true : undefined}
        className={`wl-input wl-input-${variant} wl-select-trigger`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span
          className="min-w-0 truncate"
          style={{ color: selected ? "var(--wl-fg)" : "var(--wl-faint)" }}
        >
          {selected || placeholder}
        </span>
        <ChevronDown
          size={14}
          strokeWidth={2}
          aria-hidden="true"
          className="shrink-0 transition-transform duration-200"
          style={{ color: "var(--wl-faint)", transform: open ? "rotate(180deg)" : undefined }}
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="listbox"
            aria-label={field.label}
            className="wl-select-menu absolute left-0 right-0 z-40 mt-1.5 max-h-56 overflow-y-auto p-1"
          >
            {options.length === 0 ? (
              <p className="px-2.5 py-2 text-[13px]" style={{ color: "var(--wl-faint)" }}>
                No options yet.
              </p>
            ) : (
              options.map((option) => {
                const isSelected = option === selected;
                return (
                  <button
                    key={option}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className="wl-select-option flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-[13.5px]"
                    onClick={() => {
                      onChange(option);
                      setOpen(false);
                    }}
                  >
                    <span className="min-w-0 truncate">{option}</span>
                    {isSelected && <Check size={13} strokeWidth={2.25} className="shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}

const EMAIL_DOMAINS = [
  "gmail.com",
  "hotmail.com",
  "icloud.com",
  "outlook.com",
  "yahoo.com",
  "zoho.com",
] as const;

type EmailDomainSuggestion = {
  local: string;
  query: string;
  domains: string[];
  mode: "all" | "prefix" | "correct";
};

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[b.length];
}

/**
 * Domain hints for the email field. Exact domains hide the panel; a typo gets
 * a single "did you mean" correction while a partial domain filters the list.
 */
function emailDomainSuggestion(value: string): EmailDomainSuggestion | null {
  const at = value.lastIndexOf("@");
  if (at < 0) return null;
  const local = value.slice(0, at);
  const query = value.slice(at + 1).trim().toLowerCase();
  if (!query) return { local, query, domains: [...EMAIL_DOMAINS], mode: "all" };
  if ((EMAIL_DOMAINS as readonly string[]).includes(query)) return null;

  const matches = EMAIL_DOMAINS.filter((domain) => domain.startsWith(query));
  if (matches.length > 0) {
    return { local, query, domains: matches, mode: "prefix" };
  }

  // Compare against the whole domain and its hostname so @gmal and @gmal.com
  // both point at @gmail.com.
  let best: { domain: string; distance: number } | null = null;
  for (const domain of EMAIL_DOMAINS) {
    const distance = Math.min(
      editDistance(query, domain),
      editDistance(query, domain.split(".")[0] ?? domain),
    );
    if (!best || distance < best.distance) best = { domain, distance };
  }
  if (best && best.distance <= 2) {
    return { local, query, domains: [best.domain], mode: "correct" };
  }
  return null;
}

function EmailDomainInput({
  field,
  form,
  variant,
  layout,
  disabled,
  inputClass,
}: {
  field: WaitlistField;
  form: WaitlistFormApi;
  variant: FieldVariant;
  layout: "stacked" | "inline";
  disabled?: boolean;
  inputClass: string;
}) {
  const value = form.values[field.key] ?? "";
  const error = form.errors[field.key];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const blurTimer = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const suggestion = dismissed ? null : emailDomainSuggestion(value);
  const domains = suggestion?.domains ?? [];
  const active = domains.length > 0 ? Math.min(activeIndex, domains.length - 1) : -1;
  const selected = active >= 0 ? domains[active] : null;
  const listId = `wl-${variant}-${field.key}-domains`;

  const cancelBlur = () => {
    if (blurTimer.current === null) return;
    window.clearTimeout(blurTimer.current);
    blurTimer.current = null;
  };

  useEffect(() => () => cancelBlur(), []);

  const apply = (domain: string) => {
    if (!suggestion) return;
    const next = `${suggestion.local}@${domain}`;
    form.setValue(field.key, next);
    setDismissed(true);
    setActiveIndex(0);
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(next.length, next.length);
    });
  };

  return (
    <div className="relative min-w-0">
      <input
        ref={inputRef}
        id={`wl-${variant}-${field.key}`}
        name={field.key}
        value={value}
        disabled={disabled}
        aria-label={field.label}
        aria-required={field.required || field.key === "email" ? true : undefined}
        aria-invalid={error ? true : undefined}
        aria-autocomplete="list"
        aria-expanded={Boolean(suggestion)}
        aria-controls={suggestion ? listId : undefined}
        className={inputClass}
        type={field.type}
        autoComplete="email"
        placeholder={field.placeholder || field.label}
        onChange={(event) => {
          cancelBlur();
          setDismissed(false);
          setActiveIndex(0);
          form.setValue(field.key, event.target.value);
        }}
        onKeyDown={(event) => {
          if (suggestion && suggestion.domains.length > 0) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActiveIndex((current) => {
                const base = Math.min(current, suggestion.domains.length - 1);
                return (base + step + suggestion.domains.length) % suggestion.domains.length;
              });
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              setDismissed(true);
              return;
            }
            if (event.key === "Enter") {
              if (selected) {
                event.preventDefault();
                event.stopPropagation();
                apply(selected);
                return;
              }
            }
          }
          if (event.key === "Enter" && layout === "inline") form.submit();
        }}
        onFocus={() => {
          cancelBlur();
          setDismissed(false);
        }}
        onBlur={() => {
          cancelBlur();
          blurTimer.current = window.setTimeout(() => {
            blurTimer.current = null;
            setDismissed(true);
          }, 120);
        }}
      />

      {suggestion && domains.length > 0 && (
        <div className="wl-suggest absolute left-0 right-0 top-full z-30 mt-2">
          {suggestion.mode === "correct" ? (
            <p
              id={listId}
              className="rounded-[12px] border px-3 py-2.5 text-[12px] leading-snug shadow-[var(--wl-shadow-lift)]"
              style={{
                borderColor: "var(--wl-border)",
                background: "var(--wl-surface)",
                color: "var(--wl-muted)",
              }}
            >
              Did you mean{" "}
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => apply(domains[0])}
                className="font-semibold underline decoration-2 underline-offset-2 transition-opacity hover:opacity-75"
                style={{ color: "var(--wl-fg)", textDecorationColor: "var(--wl-accent)" }}
              >
                @{domains[0]}
              </button>
              ?
            </p>
          ) : (
            <div
              id={listId}
              role="listbox"
              aria-label="Email domain suggestions"
              className="flex flex-wrap gap-1.5 rounded-[12px] border p-2 shadow-[var(--wl-shadow-lift)]"
              style={{
                borderColor: "var(--wl-border)",
                background: "var(--wl-surface)",
              }}
            >
              {domains.map((domain, index) => {
                const isSelected = index === active;
                return (
                  <button
                    key={domain}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => apply(domain)}
                    className="inline-flex h-7 items-center rounded-full border px-2.5 text-[12px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]"
                    style={{
                      background: "var(--wl-surface-subtle)",
                      borderColor: isSelected ? "var(--wl-accent)" : "transparent",
                      color: isSelected ? "var(--wl-fg)" : "var(--wl-muted)",
                    }}
                  >
                    <span>@{domain}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function WaitlistFields({
  config,
  form,
  variant,
  layout = "stacked",
  disabled,
  fields: fieldSubset,
  onSubmit,
  submitLabel,
}: {
  config: WaitlistConfig;
  form: WaitlistFormApi;
  variant: FieldVariant;
  layout?: "stacked" | "inline";
  disabled?: boolean;
  /** Render only these fields; defaults to the whole configured form. */
  fields?: WaitlistField[];
  /** Replaces the default submit handler (used by flow pages for Next). */
  onSubmit?: (event?: React.FormEvent) => void;
  /** Replaces the primary button label. */
  submitLabel?: string;
}) {
  const fields = fieldSubset ?? config.form.fields;
  const showLabels = layout !== "inline";
  const inputClass = `wl-input wl-input-${variant}`;
  const buttonClass = `wl-btn wl-btn-${variant}`;
  const submit = onSubmit ?? form.submit;
  const label = submitLabel ?? fillTextTokens(config.content.ctaLabel, config, 0);

  const renderField = (field: WaitlistField) => {
    const value = form.values[field.key] ?? "";
    const error = form.errors[field.key];
    const shared = {
      name: field.key,
      value,
      disabled,
      "aria-label": field.label,
      "aria-required": field.required || field.key === "email" ? true : undefined,
      "aria-invalid": error ? true : undefined,
      className: inputClass,
    };
    return (
      <div key={field.key} className="min-w-0" data-wl-field={field.key}>
        {showLabels && (
          <label className="wl-label" htmlFor={`wl-${variant}-${field.key}`}>
            {field.label}
            {(field.required || field.key === "email") && (
              <span aria-hidden="true" style={{ color: "var(--wl-danger)" }}>
                {" *"}
              </span>
            )}
          </label>
        )}
        {field.type === "email" ? (
          <EmailDomainInput
            field={field}
            form={form}
            variant={variant}
            layout={layout}
            disabled={disabled}
            inputClass={inputClass}
          />
        ) : field.type === "select" ? (
          <WaitlistSelect
            field={field}
            value={value}
            variant={variant}
            disabled={disabled}
            invalid={!!error}
            onChange={(next) => form.setValue(field.key, next)}
          />
        ) : field.type === "longtext" ? (
          <textarea
            {...shared}
            id={`wl-${variant}-${field.key}`}
            rows={3}
            placeholder={field.placeholder || field.label}
            onChange={(event) => form.setValue(field.key, event.target.value)}
          />
        ) : (
          <input
            {...shared}
            id={`wl-${variant}-${field.key}`}
            type={field.type}
            autoComplete={field.key === "name" ? "name" : "off"}
            placeholder={field.placeholder || field.label}
            onChange={(event) => form.setValue(field.key, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && layout === "inline") submit();
            }}
          />
        )}
        {error && <p className="wl-error">{error}</p>}
      </div>
    );
  };

  return (
    <form id="wl-form" className={cn("w-full text-left", disabled && "opacity-60")} onSubmit={submit} noValidate>
      {layout === "inline" ? (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start">
          {fields.map((field) => (
            <div key={field.key} className="min-w-0 flex-1">
              {renderField(field)}
            </div>
          ))}
          <button
            type="submit"
            data-wl-color="button"
            className={`${buttonClass} w-full shrink-0 sm:w-auto disabled:cursor-not-allowed disabled:opacity-70`}
            disabled={disabled || form.pending}
          >
            {form.pending ? "Joining…" : label}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {fields.map(renderField)}
          <button
            type="submit"
            data-wl-color="button"
            className={`${buttonClass} mt-1 w-full disabled:cursor-not-allowed disabled:opacity-70`}
            disabled={disabled || form.pending}
          >
            {form.pending ? "Joining…" : label}
          </button>
        </div>
      )}
      {form.formError && <p className="wl-error mt-2">{form.formError}</p>}
    </form>
  );
}

/* ── Paused / full notice ────────────────────────────────────────────────── */

/** Notice shown while signups are paused or the list is full. */
export type WaitlistAnnouncement = {
  id: string;
  title: string;
  linkLabel: string | null;
  linkUrl: string | null;
  titleColor: string | null;
  linkColor: string | null;
  publishedAt: string;
};

/** Announcement bars pinned to the very top of the waitlist page. */
export function WaitlistAnnouncements({
  announcements,
}: {
  announcements: WaitlistAnnouncement[];
}) {
  if (announcements.length === 0) return null;
  return (
    <div
      className="w-full border-b"
      style={{ background: "var(--wl-surface)", color: "var(--wl-fg)", borderColor: "var(--wl-border)" }}
    >
      {announcements.map((announcement) => (
        <div
          key={announcement.id}
          className="border-b last:border-b-0"
          style={{ borderColor: "var(--wl-hairline)" }}
        >
          <div className="mx-auto flex w-full max-w-6xl items-center gap-4 px-6 py-2.5 md:px-10">
            <p
              className="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-6 tracking-[-0.01em]"
              style={announcement.titleColor ? { color: announcement.titleColor } : undefined}
            >
              {announcement.title}
              {announcement.linkUrl && announcement.linkLabel ? (
                <a
                  href={announcement.linkUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-2 font-bold underline underline-offset-2 transition-opacity hover:opacity-80"
                  style={{ color: announcement.linkColor ?? "var(--wl-accent)" }}
                >
                  {announcement.linkLabel}
                </a>
              ) : null}
            </p>
            <span className="hidden shrink-0 text-[12px] sm:block" style={{ color: "var(--wl-faint)" }}>
              {new Date(announcement.publishedAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function SignupNotice({ state }: { state: "paused" | "full" | "closed" }) {
  return (
    <div className="mb-3 flex justify-center">
      <span
        className="wl-rise inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium tracking-[-0.01em]"
        style={{
          borderColor: "var(--wl-border)",
          background: "var(--wl-surface-subtle)",
          color: "var(--wl-muted)",
        }}
      >
        <span
          className="h-1.5 w-1.5 rounded-full"
          style={{ background: state === "full" ? "var(--wl-danger)" : "var(--wl-faint)" }}
          aria-hidden="true"
        />
        {state === "full"
          ? "Waitlist full"
          : state === "closed"
            ? "Waitlist closed"
            : "Signups paused"}
      </span>
    </div>
  );
}
