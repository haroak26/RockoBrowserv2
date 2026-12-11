import { marked } from "marked";
import { EMAIL_BASE_FONT as BASE_FONT, EMAIL_INK } from "@shared/email-layout";

/**
 * Rocko system mail now renders through the React email kit in
 * `server/emails`, so account, security, team and member mail share the same
 * quiet chrome as waitlist and community mail.
 */
export {
  buildAccountDeletionTemplate,
  buildContactConfirmationTemplate,
  buildContactTeamTemplate,
  buildEmailVerificationTemplate,
  buildFirstMemberTemplate,
  buildMemberAcceptedInviteTemplate,
  buildMemberDeclinedInviteTemplate,
  buildMemberLeftProjectTemplate,
  buildMemberRemovedTemplate,
  buildNewDeviceTemplate,
  buildPasswordChangeCodeTemplate,
  buildPasswordResetTemplate,
  buildProjectInviteTemplate,
  buildSignInCodeTemplate,
  buildSubscriptionUpdateTemplate,
  buildWaitlistAutoPausedTemplate,
  buildWelcomeTemplate,
  type ActionEmailTemplate,
} from "./emails/system";

export function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ─── Legacy markdown renderer ──

const WAITIMO_EMAIL_STYLES = `
  body { font-family:${BASE_FONT}; color:#000; line-height:1.6; font-size:14px; max-width:480px; margin:0 auto; padding:40px 24px 48px; background:#ffffff; }
  strong { font-weight:700; }
  em { font-style:italic; }
  ul, ol { margin:0 0 16px; padding-left:24px; }
  li { margin-bottom:4px; }
  a { color:${EMAIL_INK}; }
  blockquote { margin:0 0 16px; padding:8px 16px; border-left:3px solid #eaeaea; color:#666666; }
  code { background:#f4f4f4; padding:2px 6px; border-radius:4px; font-size:13px; font-family:'SF Mono',Menlo,monospace; }
  pre { background:#f4f4f4; padding:12px 16px; border-radius:6px; overflow-x:auto; }
  hr { border:none; border-top:1px solid #eaeaea; margin:24px 0; }
  h1 { font-size:16px; font-weight:700; margin:0 0 6px; color:#000; }
  h2 { font-size:15px; font-weight:700; margin:0 0 10px; color:#000; }
  h3 { font-size:14px; font-weight:700; margin:0 0 8px; color:#000; }
  p { margin:0 0 12px; color:#000; }
`;

export { WAITIMO_EMAIL_STYLES };

export function renderMarkdown(md: string): string {
  const body = marked(md, { breaks: true, gfm: true }) as string;
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${WAITIMO_EMAIL_STYLES}</style>
</head>
<body>
${body}
</body>
</html>`;
}
