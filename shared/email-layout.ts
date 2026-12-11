import { escapeHtml } from "./waitlist";

/**
 * Shared email chrome for every mail Rocko sends, system account mail and
 * project waitlist/community mail alike. One minimal white layout, one native
 * font stack and one black CTA, so an email looks identical in every client
 * (desktop and mobile) instead of picking up a fallback display font.
 */

/**
 * Named font stack, deliberately without `system-ui`. `system-ui` resolves to
 * a different face on every platform, Segoe UI Variable on Windows, San
 * Francisco on Apple, Roboto on Android, and Segoe UI Variable draws a 600
 * noticeably heavier than the other two, which is why the same email read as
 * bolder on desktop than on mobile. Naming the faces pins every client to the
 * same faces, and Arial/Helvetica come before Segoe UI so Windows resolves to
 * Arial instead of the heavy Segoe variable face.
 *
 * Only 400 and 700 are used anywhere in the markup. Intermediate weights like
 * 500/600 are the other half of the desktop-boldness bug: Arial has no 600, so
 * Windows synthesizes a full bold, while San Francisco and Roboto render a
 * genuine semibold. Restricting the palette to regular/bold keeps the optical
 * weight the same on every platform.
 */
export const EMAIL_BASE_FONT =
  "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, 'Segoe UI', Roboto, 'Noto Sans', sans-serif";

export const EMAIL_MONO_FONT =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

export const EMAIL_INK = "#111111";
export const EMAIL_TEXT = "#444444";
export const EMAIL_MUTED = "#999999";
export const EMAIL_HAIRLINE = "#eaeaea";
export const EMAIL_CARD = "#f7f7f8";

function brandMark(accent: string, brandName: string, logoUrl?: string | null): string {
  const image = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" height="20" alt="" style="display:inline-block;height:20px;width:auto;max-width:100%;border:0;vertical-align:middle;margin-right:9px">`
    : `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${accent};vertical-align:middle;margin-right:8px"></span>`;
  return `${image}<span style="vertical-align:middle;color:#1c1c1c">${escapeHtml(brandName)}</span>`;
}

/** Shared email chrome: a white page, a 500px column, a black rounded CTA. */
export function emailLayout({
  accent,
  brandName,
  body,
  footer,
  logoUrl,
  brandHref,
}: {
  accent: string;
  brandName: string;
  body: string;
  footer: string;
  logoUrl?: string | null;
  brandHref?: string | null;
}): string {
  const mark = brandMark(accent, brandName, logoUrl);
  // The anchor carries an explicit ink color so no client can fall back to the
  // default link blue, or repaint the wordmark with the workspace accent, which
  // is blue for some swatches, when the <style> block is stripped.
  const brand = brandHref
    ? `<a href="${escapeHtml(brandHref)}" style="text-decoration:none;color:#1c1c1c">${mark}</a>`
    : mark;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="x-apple-disable-message-reformatting">
<style>
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; width: 100%; background: #ffffff; }
body { font-family: ${EMAIL_BASE_FONT}; font-weight: 400; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
a { color: ${accent}; }
strong { font-weight: 700; }
table { border-collapse: collapse; }
@media only screen and (max-width: 600px) {
  .wl-outer { padding: 28px 18px 36px !important; }
  .wl-brand { padding-bottom: 28px !important; }
  .wl-title { font-size: 22px !important; line-height: 1.3 !important; }
  .wl-body { font-size: 15px !important; }
  .wl-btn { width: 100% !important; }
  .wl-btn a { display: block !important; text-align: center !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background:#ffffff">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#ffffff">
  <tr>
    <td align="center" class="wl-outer" style="padding:40px 24px 48px">
      <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;max-width:500px">
        <tr>
          <td class="wl-brand" style="padding:0 0 36px">
            <span style="display:inline-block;font-family:${EMAIL_BASE_FONT};font-size:17px;font-weight:700;color:#1c1c1c;letter-spacing:-0.2px;line-height:1.2">${brand}</span>
          </td>
        </tr>
        <tr>
          <td>
            ${body}
          </td>
        </tr>
        <tr>
          <td style="padding-top:40px">
            <hr style="border:none;border-top:1px solid ${EMAIL_HAIRLINE};margin:0">
          </td>
        </tr>
        <tr>
          <td style="padding-top:20px">
            <p style="margin:0;font-family:${EMAIL_BASE_FONT};font-size:12px;line-height:1.6;color:${EMAIL_MUTED}">${footer}</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export function emailHeading(text: string): string {
  return `<h1 class="wl-title" style="margin:0 0 18px;font-family:${EMAIL_BASE_FONT};font-size:22px;font-weight:400;color:#000000;letter-spacing:-0.2px;line-height:1.35">${text}</h1>`;
}

export function emailParagraph(text: string, style = ""): string {
  return `<p class="wl-body" style="margin:0 0 16px;font-family:${EMAIL_BASE_FONT};font-size:15px;font-weight:400;color:${EMAIL_TEXT};line-height:1.65${style ? `;${style}` : ""}">${text}</p>`;
}

/**
 * Muted fine print, expiry notes, "didn't do this?" warnings. `divider` draws
 * the hairline that separates it from the action above when the copy is a
 * genuinely separate thought.
 */
export function emailNote(text: string, { divider = false }: { divider?: boolean } = {}): string {
  const rule = divider
    ? `<hr style="border:none;border-top:1px solid ${EMAIL_HAIRLINE};margin:24px 0 16px">`
    : "";
  return `${rule}<p class="wl-body" style="margin:0 0 16px;font-family:${EMAIL_BASE_FONT};font-size:13px;font-weight:400;color:${EMAIL_MUTED};line-height:1.6">${text}</p>`;
}

/** Rounded grey panel for code, quotes, position, reasons and other callouts. */
export function emailCard(content: string, { padding = "16px 18px" }: { padding?: string } = {}): string {
  return `<table cellpadding="0" cellspacing="0" role="presentation" style="width:100%;margin:6px 0 18px">
  <tr>
    <td style="padding:${padding};background:${EMAIL_CARD};border-radius:12px">${content}</td>
  </tr>
</table>`;
}

/** Centred code card, the hero of every verification/security email. */
export function emailCode(code: string): string {
  return emailCard(
    `<div style="text-align:center">
    <span style="font-family:${EMAIL_MONO_FONT};font-size:28px;font-weight:400;color:${EMAIL_INK};letter-spacing:6px;word-break:break-all">${escapeHtml(code)}</span>
  </div>`,
    { padding: "22px 24px" },
  );
}

export type EmailRow = {
  label: string;
  value: string;
  /** Render the value in the mono face (addresses, codes, links). */
  mono?: boolean;
};

/**
 * Hairline label/value rows. Used only where the content really is tabular
 * (device details, plan info, credentials), prose belongs in `emailCard`.
 */
export function emailRows(rows: EmailRow[]): string {
  const trs = rows
    .map((row, index) => {
      const edge = index === rows.length - 1 ? `border-bottom:1px solid ${EMAIL_HAIRLINE};` : "";
      const valueFont = row.mono ? EMAIL_MONO_FONT : EMAIL_BASE_FONT;
      return `<tr>
      <td style="padding:11px 0;border-top:1px solid ${EMAIL_HAIRLINE};${edge}font-family:${EMAIL_BASE_FONT};font-size:12.5px;font-weight:400;color:#71717a;vertical-align:top">${row.label}</td>
      <td style="padding:11px 0;border-top:1px solid ${EMAIL_HAIRLINE};${edge}text-align:right;font-family:${valueFont};font-size:13px;font-weight:400;color:#18181b;word-break:break-word">${row.value}</td>
    </tr>`;
    })
    .join("");
  return `<table cellpadding="0" cellspacing="0" role="presentation" style="width:100%;margin:4px 0 20px;border-collapse:collapse">${trs}</table>`;
}

/** Ink-colored inline link. Never the client's default blue, never the accent. */
export function emailLink(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="color:${EMAIL_INK};text-decoration:underline;word-break:break-all">${escapeHtml(label)}</a>`;
}

/**
 * Black CTA, matching the account emails Rocko sends. Corners are 10px to
 * match the product's buttons; the mso-only roundrect keeps Outlook desktop
 * from flattening them into a square.
 */
export function emailButton(href: string, label: string, _accent?: string): string {
  const safeHref = escapeHtml(href);
  const safeLabel = escapeHtml(label);
  const vmlWidth = Math.max(168, label.length * 9 + 52);
  return `<div style="margin:24px 0">
  <!--[if mso]>
  <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${safeHref}" style="height:42px;v-text-anchor:middle;width:${vmlWidth}px;" arcsize="24%" stroke="f" fillcolor="${EMAIL_INK}">
    <w:anchorlock/>
    <center style="color:#ffffff;font-family:${EMAIL_BASE_FONT};font-size:14px;font-weight:400;letter-spacing:-0.1px">${safeLabel}</center>
  </v:roundrect>
  <![endif]-->
  <!--[if !mso]><!-- -->
  <table cellpadding="0" cellspacing="0" role="presentation" class="wl-btn" style="border-collapse:separate">
    <tr>
      <td style="border-radius:10px;background:${EMAIL_INK}">
        <a href="${safeHref}" style="display:inline-block;border-radius:10px;padding:12px 22px;font-family:${EMAIL_BASE_FONT};font-size:14px;font-weight:400;color:#ffffff;text-decoration:none;letter-spacing:-0.1px">${safeLabel}</a>
      </td>
    </tr>
  </table>
  <!--<![endif]-->
</div>`;
}
