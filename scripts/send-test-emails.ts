/**
 * Send every Rocko system email to one address for visual verification.
 *
 *   npx tsx scripts/send-test-emails.ts [recipient]
 *
 * Renders the real templates (same builders the product uses), sends through
 * Resend with the inline CID logo, and prefixes every subject with "[Test]"
 * so the batch is easy to find and delete. Links point at https://askrocko.com
 * unless TEST_PUBLIC_URL is set.
 */

import { DEFAULT_SYSTEM_MAIL_ADDRESS } from "@shared/email-addresses";

const TO = process.argv[2] || "harryoak35@gmail.com";
const APP_URL = (process.env.TEST_PUBLIC_URL || "https://askrocko.com").replace(/\/+$/, "");
// Templates resolve APP_URL at import time; pin it before the dynamic imports.
process.env.PUBLIC_URL = APP_URL;

const [templates, logo, resend] = await Promise.all([
  import("../server/emailTemplates"),
  import("../server/email-logo"),
  import("../server/resend"),
]);

const {
  buildEmailVerificationTemplate,
  buildSignInCodeTemplate,
  buildPasswordResetTemplate,
  buildNewDeviceTemplate,
  buildWelcomeTemplate,
  buildSubscriptionUpdateTemplate,
  buildAccountDeletionTemplate,
  buildProjectInviteTemplate,
  buildMemberAcceptedInviteTemplate,
  buildMemberDeclinedInviteTemplate,
  buildMemberLeftProjectTemplate,
  buildMemberRemovedTemplate,
  buildContactConfirmationTemplate,
  buildContactTeamTemplate,
} = templates;
const { sendViaResend } = resend;
const { hasEmailMarkCid, waitimoEmailMarkAttachment } = logo;

type Outgoing = { name: string; subject: string; html: string; text: string };

const emails: Outgoing[] = [
  { name: "email verification code", subject: "[Test] Verify your Rocko email address", ...buildEmailVerificationTemplate("482913") },
  { name: "sign-in code (2FA)", subject: "[Test] Confirm your sign-in", ...buildSignInCodeTemplate("482913") },
  { name: "password reset", subject: "[Test] Reset your Rocko password", ...buildPasswordResetTemplate(`${APP_URL}/auth/reset-password?token=sample-reset-token`) },
  { name: "new device sign-in", subject: "[Test] New sign-in to your Rocko account", ...buildNewDeviceTemplate("Harry", TO, { browser: "Safari 18", os: "iOS 18.2", ip: "203.0.113.42", location: "London, United Kingdom", time: "Sun, 04 Oct 2026 19:20:00 GMT" }) },
  { name: "welcome", subject: "[Test] Welcome to Rocko", ...buildWelcomeTemplate("Harry Oak", { projectName: "Acme Beta" }) },
  { name: "subscription started", subject: "[Test] You're now on the Business plan", ...buildSubscriptionUpdateTemplate("Harry", "Business", "new", "1 November 2026") },
  { name: "subscription updated", subject: "[Test] Your Rocko plan has been updated", ...buildSubscriptionUpdateTemplate("Harry", "Business", "updated") },
  { name: "subscription cancelled", subject: "[Test] Your Rocko subscription has been cancelled", ...buildSubscriptionUpdateTemplate("Harry", "Business", "cancelled", "1 November 2026") },
  { name: "account deletion", subject: "[Test] Your Rocko account has been deleted", ...buildAccountDeletionTemplate("Harry", TO) },
  { name: "project invite", subject: "[Test] You've been invited to Acme", ...buildProjectInviteTemplate("Alex Chen", "Acme", `${APP_URL}/invite?token=sample`) },
  { name: "member accepted", subject: "[Test] Sam Rivera joined Acme", ...buildMemberAcceptedInviteTemplate("Acme", "Sam Rivera", "sam@example.com", "editor") },
  { name: "member declined", subject: "[Test] Sam Rivera declined the invitation", ...buildMemberDeclinedInviteTemplate("Acme", "Sam Rivera", "sam@example.com") },
  { name: "member left", subject: "[Test] Sam Rivera left Acme", ...buildMemberLeftProjectTemplate("Acme", "Sam Rivera", "sam@example.com", "editor") },
  { name: "member removed", subject: "[Test] Sam Rivera was removed from Acme", ...buildMemberRemovedTemplate("Acme", "Sam Rivera", "sam@example.com", "Alex Chen") },
  { name: "contact confirmation", subject: "[Test] We've received your message", ...buildContactConfirmationTemplate("Harry", "Pricing question", "Hi team,\n\nDoes the Business plan include custom domains on every project?\n\nThanks,\nHarry") },
  { name: "contact team copy", subject: "[Test] New contact form message", ...buildContactTeamTemplate("Harry", TO, "Pricing question", "Hi team,\n\nDoes the Business plan include custom domains on every project?\n\nThanks,\nHarry") },
];

const fromName = process.env.SYSTEM_FROM_NAME || process.env.RESEND_FROM_NAME || "Rocko";
const fromEmail =
  process.env.SYSTEM_FROM_EMAIL || process.env.SECURE_EMAIL || process.env.SMTP_FROM || DEFAULT_SYSTEM_MAIL_ADDRESS;
const from = { email: fromEmail, name: fromName };

console.log(`Sending ${emails.length} system emails to ${TO} from ${fromName} <${fromEmail}>\n`);

let sent = 0;
const failures: string[] = [];

for (const [index, email] of emails.entries()) {
  const mark = hasEmailMarkCid(email.html) ? waitimoEmailMarkAttachment() : null;
  const ok = await sendViaResend({
    to: TO,
    subject: email.subject,
    htmlContent: email.html,
    textContent: email.text,
    from,
    ...(mark ? { attachments: [mark] } : {}),
  });
  if (ok) {
    sent += 1;
    console.log(`  ${index + 1}/${emails.length}  sent  ${email.name}`);
  } else {
    failures.push(email.name);
    console.log(`  ${index + 1}/${emails.length}  FAIL  ${email.name}`);
  }
  await new Promise((resolve) => setTimeout(resolve, 700));
}

console.log(`\n${sent}/${emails.length} sent${failures.length ? ` — failed: ${failures.join(", ")}` : ""}`);
if (failures.length) process.exitCode = 1;
