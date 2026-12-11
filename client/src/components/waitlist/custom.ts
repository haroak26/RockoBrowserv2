import { escapeHtml, type WaitlistConfig, type WaitlistField } from "@shared/waitlist";
import { formatCount, type SubmitResult } from "./shared";

/**
 * Builds the custom template document: tokens become real markup, text values
 * are escaped, and the result is sanitized before it touches the DOM.
 */

const TEXT_TOKEN_VALUES: Array<[RegExp, (config: WaitlistConfig, count: number) => string]> = [
  [/\{\{\s*brand_name\s*\}\}/g, (c) => c.brand.name],
  [/\{\{\s*headline\s*\}\}/g, (c) => c.content.headline],
  [/\{\{\s*subheadline\s*\}\}/g, (c) => c.content.subheadline],
  [/\{\{\s*eyebrow\s*\}\}/g, (c) => c.content.eyebrow],
  [/\{\{\s*cta_label\s*\}\}/g, (c) => c.content.ctaLabel],
  [/\{\{\s*note\s*\}\}/g, (c) => c.content.note],
  [/\{\{\s*subscriber_count\s*\}\}/g, (_c, count) => formatCount(count)],
  [/\{\{\s*year\s*\}\}/g, () => String(new Date().getFullYear())],
];

function fillText(html: string, config: WaitlistConfig, count: number): string {
  let output = html;
  for (const [pattern, read] of TEXT_TOKEN_VALUES) {
    output = output.replace(pattern, () => escapeHtml(read(config, count)));
  }
  return output;
}

function fieldMarkup(field: WaitlistField): string {
  const label = `<span class="wl-label">${escapeHtml(field.label)}</span>`;
  if (field.type === "select") {
    const options = (field.options ?? [])
      .map((option) => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`)
      .join("");
    return `<label class="wl-field">${label}<select class="wl-input wl-input-plain" name="${escapeHtml(field.key)}" data-wl-input${
      field.required ? " required" : ""
    }><option value="">${escapeHtml(field.placeholder || "Select an option")}</option>${options}</select></label>`;
  }
  return `<label class="wl-field">${label}<input class="wl-input wl-input-plain" name="${escapeHtml(field.key)}" data-wl-input type="${escapeHtml(
    field.type,
  )}" placeholder="${escapeHtml(field.placeholder || field.label)}"${field.required ? " required" : ""} /></label>`;
}

function submitMarkup(config: WaitlistConfig): string {
  return `<button type="submit" class="wl-btn wl-btn-plain">${escapeHtml(config.content.ctaLabel)}</button>`;
}

function formMarkup(config: WaitlistConfig): string {
  return `<form class="wl-form" data-wl-form novalidate>${config.form.fields
    .map(fieldMarkup)
    .join("")}${submitMarkup(config)}</form>`;
}

export function renderCustomHtml(html: string, config: WaitlistConfig, count: number): string {
  let output = html.replace(/\{\{\s*form\s*\}\}/g, () => formMarkup(config));
  output = output.replace(/\{\{\s*submit\s*\}\}/g, () => submitMarkup(config));
  output = output.replace(/\{\{\s*field:([a-z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const field = config.form.fields.find((candidate) => candidate.key === key);
    return field ? fieldMarkup(field) : "";
  });
  return fillText(output, config, count);
}

export function renderCustomSuccess(config: WaitlistConfig, result: SubmitResult, count: number): string {
  const source = config.custom.successHtml || DEFAULT_SUCCESS_FALLBACK;
  const position = typeof result.position === "number" ? result.position : null;
  const referralUrl = result.referralUrl ?? "";
  const headline = result.pending
    ? "Check your inbox"
    : result.duplicate
      ? "You're already on the list"
      : config.success.headline;
  const body = result.pending
    ? result.message || "We sent you a link to verify your email."
    : result.duplicate
      ? result.message || "You were already on the list."
      : config.success.body;
  let output = source
    .replace(/\{\{\s*success_headline\s*\}\}/g, () => escapeHtml(headline))
    .replace(/\{\{\s*success_body\s*\}\}/g, () => escapeHtml(body))
    .replace(/\{\{\s*message\s*\}\}/g, () => escapeHtml(result.message ?? ""))
    .replace(/\{\{\s*position\s*\}\}/g, () =>
      position !== null ? escapeHtml(new Intl.NumberFormat("en").format(position)) : "",
    )
    .replace(/\{\{\s*referral_url\s*\}\}/g, () =>
      config.success.showReferral && referralUrl ? escapeHtml(referralUrl) : "",
    );
  if (!config.success.showReferral || !referralUrl) {
    output = output.replace(/<[a-z][^>]*data-wl-referral[^>]*>[\s\S]*?<\/[a-z]+>/gi, "");
  }
  if (position === null) {
    output = output.replace(/<p class="wl-position">[\s\S]*?<\/p>/gi, "");
  }
  output = fillText(output, config, count);
  return output;
}

const DEFAULT_SUCCESS_FALLBACK = `<div class="wl-page">
  <main class="wl-main">
    <h1>{{success_headline}}</h1>
    <p class="wl-sub">{{success_body}}</p>
    <p class="wl-position">#{{position}}</p>
    <code class="wl-link">{{referral_url}}</code>
  </main>
</div>`;

/**
 * Scopes the author's CSS to the custom page. `@scope` keeps user selectors
 * from leaking into the app shell or the configurator.
 */
export function scopeCustomCss(css: string): string {
  return [
    `@scope (.wl-custom) {`,
    `  :where(.wl-form) { display: flex; flex-direction: column; gap: 14px; }`,
    `  :where(.wl-field) { display: block; }`,
    `  :where(.wl-form .wl-field) { margin-bottom: 0; }`,
    `  :where(.wl-label) { display: block; margin-bottom: 6px; font-size: 12px; font-weight: 500; line-height: 1.4; color: var(--wl-muted); }`,
    `  :where(.wl-input-plain) { height: 44px; width: 100%; padding: 0 14px; border-radius: 8px; border: 1px solid var(--wl-border); background: var(--wl-field); color: var(--wl-fg); font: inherit; font-size: 14px; outline: none; }`,
    `  :where(.wl-input-plain:focus) { border-color: var(--wl-fg); }`,
    `  :where(.wl-btn-plain) { height: 44px; padding: 0 20px; border: 0; border-radius: 8px; background: var(--wl-btn-bg); color: var(--wl-btn-fg); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }`,
    `  :where(.wl-btn-plain:disabled) { opacity: 0.55; cursor: default; }`,
    `}`,
    `@scope (.wl-custom) {`,
    css,
    `}`,
  ].join("\n");
}
