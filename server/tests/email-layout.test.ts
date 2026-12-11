import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EMAIL_BASE_FONT } from "@shared/email-layout";
import {
  buildAccountDeletionTemplate,
  buildContactConfirmationTemplate,
  buildNewDeviceTemplate,
  buildPasswordChangeCodeTemplate,
  buildPasswordResetTemplate,
  buildSignInCodeTemplate,
  buildWelcomeTemplate,
} from "../emailTemplates";
import { WAITIMO_EMAIL_MARK_CID, waitimoEmailMarkAttachment } from "../email-logo";
import { buildCommunityWelcomeEmail } from "../lib/community/emails";
import { buildMemberCredentialsEmail, buildMemberMagicLinkEmail } from "../lib/member/emails";
import { buildWaitlistConfirmationEmail, buildWaitlistConfirmedEmail } from "../lib/waitlist/emails";

const NAMED_STACK_START = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial";

/** `system: true` for the templates that carry the Rocko lockup inline. */
function sampleEmails(): { name: string; html: string; system: boolean }[] {
  return [
    { name: "system sign-in code", system: true, html: buildSignInCodeTemplate("482913").html },
    { name: "system password change code", system: true, html: buildPasswordChangeCodeTemplate("4821").html },
    { name: "system welcome", system: true, html: buildWelcomeTemplate("Alex Chen").html },
    { name: "system password reset", system: true, html: buildPasswordResetTemplate("https://askrocko.com/auth/reset-password?token=x").html },
    {
      name: "waitlist confirmation",
      system: false,
      html: buildWaitlistConfirmationEmail({
        brandName: "Acme",
        waitlistName: "Acme Beta",
        code: "482913",
        accent: "#f97316",
        expiresHours: 48,
      }).html,
    },
    {
      name: "waitlist confirmed",
      system: false,
      html: buildWaitlistConfirmedEmail({
        brandName: "Acme",
        waitlistName: "Acme Beta",
        headline: "You're on the list",
        body: "Your position is saved.",
        position: 128,
        effectivePosition: 113,
        referrals: 3,
        referralUrl: "https://acme.com/w/acme-beta?ref=ALEX42",
        accent: "#f97316",
        unsubscribeUrl: "https://acme.com/unsubscribe?token=x",
      }).html,
    },
    {
      name: "community welcome",
      system: false,
      html: buildCommunityWelcomeEmail({
        brandName: "Acme",
        communityName: "Acme Builders",
        subject: "You're in",
        body: "Hi {{name}}",
        communityUrl: "https://acme.com/c/acme",
        memberName: "Priya",
        accent: "#f97316",
      }).html,
    },
    {
      name: "member sign-in details",
      system: false,
      html: buildMemberCredentialsEmail({
        communityName: "Acme Builders",
        signInUrl: "https://acme.com/c/acme/auth?next=/c/acme",
        email: "alex@example.com",
        password: "welcome-4821",
        magicUrl: "https://acme.com/api/communities/acme/member/magic?token=sample",
        expiresMinutes: 30,
      }).html,
    },
    {
      name: "member magic link",
      system: false,
      html: buildMemberMagicLinkEmail({
        communityName: "Acme Builders",
        email: "alex@example.com",
        magicUrl: "https://acme.com/api/communities/acme/member/magic?token=sample",
        expiresMinutes: 30,
      }).html,
    },
  ];
}

test("system and project mail share one named font stack", () => {
  assert.ok(EMAIL_BASE_FONT.startsWith(NAMED_STACK_START));
  // `system-ui` resolves to a different face per platform and Segoe UI Variable
  // draws a 600 heavier than San Francisco, which is what made the same email
  // look bolder on desktop than on mobile.
  assert.ok(!EMAIL_BASE_FONT.includes("system-ui"));
  for (const email of sampleEmails()) {
    assert.ok(
      email.html.includes(EMAIL_BASE_FONT),
      `${email.name} should use the shared font stack`,
    );
    assert.ok(!email.html.includes("system-ui"), `${email.name} should not use system-ui`);
    assert.match(email.html, /-webkit-text-size-adjust:\s*100%/, `${email.name} should disable text inflation`);
  }
});

test("mail uses only regular and bold weights so desktop and mobile match", () => {
  for (const email of sampleEmails()) {
    // Arial has no 500/600, so Windows synthesizes a full bold while Apple and
    // Android render a real semibold — the desktop-boldness bug. Only 400/700
    // may appear.
    assert.ok(
      !/font-weight:\s*(?:500|600)\b/.test(email.html),
      `${email.name} must not use intermediate font weights`,
    );
  }
});

test("headings, buttons and copy carry no bold emphasis", () => {
  for (const email of sampleEmails()) {
    assert.doesNotMatch(
      email.html,
      /<h1[^>]*font-weight:\s*700/,
      `${email.name} should keep headings regular weight`,
    );
    assert.doesNotMatch(
      email.html,
      /font-size:14px;font-weight:700/,
      `${email.name} should keep buttons regular weight`,
    );
    assert.doesNotMatch(email.html, /<strong[\s>]/, `${email.name} should not bold copy`);
  }
});

test("system mail embeds the mark as a CID attachment with an ink wordmark", () => {
  for (const email of sampleEmails().filter((e) => e.system)) {
    assert.ok(
      email.html.includes(`cid:${WAITIMO_EMAIL_MARK_CID}`),
      `${email.name} should reference the inline mark`,
    );
    // `data:` URIs are stripped by Gmail and unsupported in Outlook for
    // Windows; the CID attachment is what makes blocked-image inboxes render.
    assert.ok(!email.html.includes("data:image/png;base64"), `${email.name} must not inline the mark as a data URI`);
    // The image is decorative: the adjacent "Rocko" wordmark is the label, so
    // blocked-image inboxes never show a doubled "Rocko".
    assert.match(email.html, /<img[^>]*alt=""/, `${email.name} should keep the mark decorative`);
    assert.match(email.html, /<span style="vertical-align:middle;color:#1c1c1c">Rocko<\/span>/, `${email.name} should paint the wordmark ink`);
  }
});

test("project mail never renders the wordmark as the default link blue", () => {
  for (const email of sampleEmails()) {
    assert.match(email.html, /<span style="vertical-align:middle;color:#1c1c1c">/, `${email.name} should pin the brand color inline`);
    assert.ok(!/#0070f3|#4682B4/i.test(email.html), `${email.name} should not use stray legacy blues`);
  }
});

test("the CID attachment is the bytes of the hosted email mark", () => {
  const attachment = waitimoEmailMarkAttachment();
  assert.ok(attachment, "the built-in mark should produce an attachment");
  assert.equal(attachment.contentId, WAITIMO_EMAIL_MARK_CID);
  assert.equal(attachment.contentType, "image/png");

  const png = readFileSync(join(process.cwd(), "client", "public", "email-mark.png"));
  assert.equal(attachment.content, png.toString("base64"), "email-mark-data.ts is stale — run `npm run email:mark`");

});

test("buttons match the product's corner radius", () => {
  const html = buildWelcomeTemplate("Alex Chen").html;
  assert.match(html, /border-radius:10px/, "buttons should be rounded like the app");
  assert.match(html, /v:roundrect/, "Outlook should get a rounded VML fallback");
});

test("layouts vary by email type instead of reusing one row table", () => {
  const device = buildNewDeviceTemplate("Alex", "alex@example.com", { ip: "203.0.113.4" }).html;
  assert.match(device, /padding:11px 0/, "device details should stay in hairline rows");

  const welcome = buildWelcomeTemplate("Alex Chen", { projectName: "Acme" }).html;
  assert.ok(!/padding:11px 0/.test(welcome), "welcome should not fall back to the row table");
  assert.match(welcome, /background:#f7f7f8/, "welcome should summarize the workspace in a card");

  const deletion = buildAccountDeletionTemplate("Alex", "alex@example.com").html;
  assert.ok(!/padding:11px 0/.test(deletion), "account deletion should not use the row table");
  assert.ok(!/background:#f7f7f8/.test(deletion), "account deletion no longer uses a card");

  const contact = buildContactConfirmationTemplate("Alex", "Pricing", "Hello there").html;
  assert.match(contact, /background:#f7f7f8/, "the contact message should render as a quote card");
  assert.ok(!/padding:11px 0/.test(contact), "a message is not tabular data");
});

test("member sign-in mail belongs to one community, not a shared portal", () => {
  const details = buildMemberCredentialsEmail({
    communityName: "Acme Builders",
    signInUrl: "https://acme.com/c/acme/auth?next=/c/acme",
    email: "alex@example.com",
    password: "welcome-4821",
    magicUrl: "https://acme.com/api/communities/acme/member/magic?token=sample",
    expiresMinutes: 30,
  });
  assert.equal(details.subject, "Your Acme Builders sign-in details");
  assert.match(details.html, /Acme Builders/, "the credentials mail names the community");
  assert.match(details.html, /\/c\/acme\/auth/, "the sign-in button points at the community auth page");
  assert.doesNotMatch(details.html, /member\/portal/, "the old shared portal is gone");

  const magic = buildMemberMagicLinkEmail({
    communityName: "Acme Builders",
    email: "alex@example.com",
    magicUrl: "https://acme.com/api/communities/acme/member/magic?token=sample",
    expiresMinutes: 30,
  });
  assert.equal(magic.subject, "Your Acme Builders sign-in link");
  assert.match(magic.html, /Acme Builders/, "the magic link is branded for the community");
  assert.doesNotMatch(magic.html, /member\/portal/, "the magic link never points at a shared portal");

});
