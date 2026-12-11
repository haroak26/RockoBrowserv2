import {
  buildPasswordResetTemplate,
  buildPasswordChangeCodeTemplate,
  buildSignInCodeTemplate,
  buildEmailVerificationTemplate,
  buildFirstMemberTemplate,
  buildNewDeviceTemplate,
  buildWelcomeTemplate,
  buildProjectInviteTemplate,
  buildMemberAcceptedInviteTemplate,
  buildMemberDeclinedInviteTemplate,
  buildMemberLeftProjectTemplate,
  buildMemberRemovedTemplate,
  buildSubscriptionUpdateTemplate,
  buildAccountDeletionTemplate,
  buildContactConfirmationTemplate,
  buildContactTeamTemplate,
  buildWaitlistAutoPausedTemplate,
} from "./emailTemplates";
import { sendViaResend } from "./resend";
import {
  hasEmailMarkCid,
  WAITIMO_EMAIL_MARK_CID,
  waitimoEmailMarkAttachment,
  type EmailAttachment,
} from "./email-logo";
import {
  DEFAULT_SYSTEM_MAIL_ADDRESS,
  DEFAULT_WAITLISTS_MAIL_DOMAIN,
  projectMailLocalPart,
} from "@shared/email-addresses";

export { stripHtml, renderMarkdown } from "./emailTemplates";

function sanitizeName(name: string): string {
  return name.replace(/[\r\n"]/g, "");
}

// ─── Auth / Transactional Emails ───────────────────────────────────

export async function sendPasswordResetEmail(
  to: string,
  token: string,
  baseUrl: string,
): Promise<boolean> {
  const link = `${baseUrl}/auth/reset-password?token=${token}`;
  const { html, text } = buildPasswordResetTemplate(link);
  return sendSecureMail(to, "Reset your Rocko password", text, html);
}

/** 4-digit code that confirms a signed-in password change from account settings. */
export async function sendPasswordChangeCodeEmail(to: string, code: string): Promise<boolean> {
  const { html, text } = buildPasswordChangeCodeTemplate(code);
  return sendSecureMail(to, "Confirm your Rocko password change", text, html);
}

// ─── Helpers ───────────────────────────────────────────────────────

function getSecureFrom(): { name: string; email: string } {
  const defaultName = process.env.SYSTEM_FROM_NAME || process.env.RESEND_FROM_NAME || "Rocko";
  // RESEND_FROM_EMAIL and WAITLIST_FROM_EMAIL are deliberately NOT consulted
  // here: the first is the pre-verification fallback on the apex domain and the
  // second is the per-workspace sender, so either one would put account,
  // security, billing and team mail on the wrong domain. Everything system-side
  // resolves to the system subdomain.
  const raw = process.env.SYSTEM_FROM_EMAIL;
  if (raw) {
    const match = raw.match(/^(?:"?([^"]*)"?\s+)?<(.+)>$/);
    if (match) return { name: match[1] || defaultName, email: match[2] };
    if (raw.includes("@")) return { name: defaultName, email: raw };
    return { name: defaultName, email: raw };
  }
  return { name: defaultName, email: DEFAULT_SYSTEM_MAIL_ADDRESS };
}

/** Every inline image the HTML references: caller-provided first, then the built-in mark. */
function usedAttachments(
  htmlContent: string,
  provided?: EmailAttachment[],
): EmailAttachment[] {
  const used = (provided ?? []).filter((attachment) =>
    htmlContent.includes(`cid:${attachment.contentId}`),
  );
  if (hasEmailMarkCid(htmlContent) && !used.some((a) => a.contentId === WAITIMO_EMAIL_MARK_CID)) {
    const mark = waitimoEmailMarkAttachment();
    if (mark) used.push(mark);
  }
  return used;
}

/**
 * System-branded transactional mail (account, security, and now the unified
 * member sign-in details). Always leaves from the system subdomain so member
 * credentials are never attributed to an individual waitlist or community.
 */
export async function sendSystemEmail(
  to: string,
  subject: string,
  textContent: string,
  htmlContent: string,
  replyTo?: string,
): Promise<boolean> {
  return sendSecureMail(to, subject, textContent, htmlContent, replyTo);
}

async function sendSecureMail(to: string, subject: string, textContent: string, htmlContent: string, replyTo?: string): Promise<boolean> {
  const from = getSecureFrom();
  return sendTransactionalMail({ to, subject, textContent, htmlContent, replyTo, from });
}

interface TransactionalMailParams {
  to: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  textContent: string;
  replyTo?: string;
  from?: { email: string; name?: string };
  /** Extra delivery headers (List-Unsubscribe, etc.). */
  headers?: Record<string, string>;
  /** Inline (Content-ID) images; only the ones the HTML references are sent. */
  attachments?: EmailAttachment[];
}

/** Delivers through Resend with inline images preserved as CID attachments. */
async function deliverViaResend(
  params: TransactionalMailParams,
  from: { email: string; name?: string },
): Promise<boolean> {
  const attachments = usedAttachments(params.htmlContent, params.attachments);
  return sendViaResend({
    ...params,
    from,
    attachments: attachments.length ? attachments : undefined,
  });
}

async function sendTransactionalMail(params: TransactionalMailParams): Promise<boolean> {
  // System mail (welcome, billing, account deletion, auth) reaches this without
  // a `from`, so default it here rather than trusting the provider's own
  // fallback address — that keeps every Rocko-sent message on the system
  // subdomain. Project mail always passes its slug address explicitly.
  const from = params.from ?? getSecureFrom();
  const ok = await deliverViaResend(params, from);
  if (!ok) console.warn("[email] Resend not configured or delivery failed — email not sent:", params.subject);
  return ok;
}

function getInviteSender(): { email: string; name?: string } {
  const system = getSecureFrom();
  return {
    email: process.env.RESEND_INVITE_EMAIL || system.email,
    name: process.env.RESEND_INVITE_NAME || system.name,
  };
}

/** Team-management emails (invites, accept/decline/left/removed) — sent via the
 *  dedicated invite sender (RESEND_INVITE_EMAIL / RESEND_INVITE_NAME) when configured,
 *  otherwise from the system sender like every other account email. */
async function sendTeamMail(params: TransactionalMailParams): Promise<boolean> {
  const from = getInviteSender();
  if (await deliverViaResend(params, from)) return true;
  console.warn("[email] Team email not sent (Resend failed):", params.subject, "→", params.to);
  return false;
}

export async function sendSignInCodeEmail(
  to: string,
  code: string,
): Promise<void> {
  const { html, text } = buildSignInCodeTemplate(code);
  await sendSecureMail(to, "Confirm your Rocko sign-in", text, html);
}

export async function sendEmailVerificationEmail(
  to: string,
  code: string,
): Promise<boolean> {
  const { html, text } = buildEmailVerificationTemplate(code);
  return sendSecureMail(to, "Verify your Rocko email address", text, html);
}

export async function sendWelcomeEmail(
  to: string,
  name: string,
  details?: { projectName?: string },
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildWelcomeTemplate(name, details);
  await sendTransactionalMail({
    to,
    toName: name,
    subject: "Welcome to Rocko!",
    htmlContent,
    textContent,
  });
}

/** One-time note to the workspace owner when their first member confirms. */
export async function sendFirstMemberEmail(
  to: string,
  ownerName: string,
  projectName: string,
  memberName: string,
  memberEmail: string,
  position: number,
): Promise<boolean> {
  const { html, text } = buildFirstMemberTemplate(
    ownerName,
    projectName,
    memberName,
    memberEmail,
    position,
  );
  return sendSystemEmail(
    to,
    `Your first member joined ${sanitizeName(projectName)}`,
    text,
    html,
  );
}

/** Tell the workspace owner that a waitlist hit its signup cap and was paused. */
export async function sendWaitlistAutoPausedEmail(
  to: string,
  ownerName: string,
  projectName: string,
  waitlistName: string,
  maxSignups: number,
  waitlistId: string,
): Promise<boolean> {
  const { html, text } = buildWaitlistAutoPausedTemplate(
    ownerName,
    projectName,
    waitlistName,
    maxSignups,
    waitlistId,
  );
  return sendSystemEmail(
    to,
    `${sanitizeName(waitlistName)} reached its signup limit`,
    text,
    html,
  );
}

// ─── Contact form ──────────────────────────────────────────────────

/** Inbox that receives contact form submissions. */
export function getContactInbox(): string {
  return process.env.CONTACT_EMAIL || "hello@askrocko.com";
}

/** Confirmation sent to the person who submitted the contact form. */
export async function sendContactConfirmationEmail(
  to: string,
  name: string,
  subject: string,
  message: string,
): Promise<boolean> {
  const { html, text } = buildContactConfirmationTemplate(name, subject, message);
  return sendSecureMail(to, "We've received your message, Rocko", text, html);
}

/** Notification sent to the team inbox, with the sender as reply-to. */
export async function sendContactTeamEmail(
  name: string,
  email: string,
  subject: string,
  message: string,
): Promise<boolean> {
  const { html, text } = buildContactTeamTemplate(name, email, subject, message);
  const safeName = sanitizeName(name);
  return sendSecureMail(getContactInbox(), `[BETASUPPORT] ${safeName} ${email}`, text, html, email);
}

export async function sendProjectInviteEmail(
  to: string,
  invitedByName: string,
  projectName: string,
  inviteUrl: string,
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildProjectInviteTemplate(invitedByName, projectName, inviteUrl);
  await sendTeamMail({ to, subject: `You've been invited to ${projectName}`, textContent, htmlContent });
}

export async function sendMemberAcceptedInviteEmail(
  to: string,
  recipientName: string | undefined,
  projectName: string,
  memberName: string,
  memberEmail: string,
  role: string,
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildMemberAcceptedInviteTemplate(projectName, memberName, memberEmail, role);
  await sendTeamMail({
    to,
    toName: recipientName,
    subject: `${memberName} joined ${projectName}`,
    htmlContent,
    textContent,
  });
}

export async function sendMemberDeclinedInviteEmail(
  to: string,
  recipientName: string | undefined,
  projectName: string,
  memberName: string,
  memberEmail: string,
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildMemberDeclinedInviteTemplate(projectName, memberName, memberEmail);
  await sendTeamMail({
    to,
    toName: recipientName,
    subject: `${memberName} declined the invitation to ${projectName}`,
    htmlContent,
    textContent,
  });
}

export async function sendMemberLeftProjectEmail(
  to: string,
  recipientName: string | undefined,
  projectName: string,
  memberName: string,
  memberEmail: string,
  role: string,
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildMemberLeftProjectTemplate(projectName, memberName, memberEmail, role);
  await sendTeamMail({
    to,
    toName: recipientName,
    subject: `${memberName} left ${projectName}`,
    htmlContent,
    textContent,
  });
}

export async function sendMemberRemovedEmail(
  to: string,
  recipientName: string | undefined,
  projectName: string,
  memberName: string,
  memberEmail: string,
  removedBy: string,
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildMemberRemovedTemplate(projectName, memberName, memberEmail, removedBy);
  await sendTeamMail({
    to,
    toName: recipientName,
    subject: `${memberName} was removed from ${projectName}`,
    htmlContent,
    textContent,
  });
}

export async function sendNewDeviceEmail(
  to: string,
  userName: string,
  deviceInfo: { browser?: string; os?: string; ip?: string; location?: string; time?: string },
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildNewDeviceTemplate(userName, to, deviceInfo);
  await sendSecureMail(to, "New sign-in to your Rocko account", textContent, htmlContent);
}

export async function sendSubscriptionUpdateEmail(
  to: string,
  name: string,
  planName: string,
  action: "new" | "cancelled" | "updated",
  billingDate?: string,
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildSubscriptionUpdateTemplate(name, planName, action, billingDate);
  const subjects: Record<string, string> = {
    new: `You're now on the ${planName} plan`,
    cancelled: "Your Rocko subscription has been cancelled",
    updated: `Your Rocko plan has been updated to ${planName}`,
  };
  await sendTransactionalMail({
    to,
    toName: name,
    subject: subjects[action],
    htmlContent,
    textContent,
  });
}

export async function sendAccountDeletionEmail(
  to: string,
  name: string,
): Promise<void> {
  const { html: htmlContent, text: textContent } = buildAccountDeletionTemplate(name, to);
  await sendTransactionalMail({
    to,
    toName: name,
    subject: "Your Rocko account has been deleted",
    htmlContent,
    textContent,
  });
}

// ─── Waitlist ──────────────────────────────────────────────────────

/**
 * Fallback for project mail sent before the sender could be resolved (a
 * waitlist or community with no project row). Project mail normally arrives
 * with an explicit `<slug>@askrocko.site` from address; this keeps the
 * same domain rather than dropping back to the apex.
 */
function getWaitlistSender(): { name: string; email: string } {
  const name = process.env.WAITLIST_FROM_NAME || process.env.RESEND_FROM_NAME || "Rocko";
  const explicit = (process.env.WAITLIST_FROM_EMAIL || "").trim();
  if (explicit) return { name, email: explicit };
  const local = projectMailLocalPart(process.env.WAITLIST_FROM_SLUG) || "noreply";
  const domain = (process.env.WAITLISTS_MAIL_DOMAIN || "").trim() || DEFAULT_WAITLISTS_MAIL_DOMAIN;
  return { name, email: `${local}@${domain}` };
}

/**
 * True when Resend is configured. Used by the waitlist flow to decide whether
 * double opt-in can complete or the signup has to be accepted without it.
 */
export function canDeliverMail(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

/**
 * Sends waitlist mail through Resend. Returns false when the provider is
 * unavailable so callers can still complete the signup and decide what to do.
 */
export async function sendWaitlistEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
  /** Project sender once the waitlists mail domain is configured. */
  from?: { name: string; email: string };
  /** Inline (Content-ID) images, e.g. the workspace logo. */
  attachments?: EmailAttachment[];
}): Promise<boolean> {
  const from = params.from ?? getWaitlistSender();
  return sendTransactionalMail({
    to: params.to,
    subject: params.subject,
    htmlContent: params.html,
    textContent: params.text,
    // Unmonitored project slugs would bounce replies; give every project mail a
    // real inbox so inbox providers see a legitimate, responsive sender.
    replyTo:
      params.replyTo ??
      (process.env.PROJECT_MAIL_REPLY_TO?.trim() ||
        process.env.CONTACT_EMAIL?.trim() ||
        "hello@askrocko.com"),
    headers: params.headers,
    attachments: params.attachments,
    from,
  });
}
