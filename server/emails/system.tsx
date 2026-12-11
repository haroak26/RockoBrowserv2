import React from "react";
import { escapeHtml } from "@shared/waitlist";
import { waitimoEmailMarkSrc } from "../email-logo";
import {
  Button,
  Card,
  Code,
  EmailLayout,
  Heading,
  Link,
  Note,
  Rows,
  Text,
  renderEmail,
  type EmailRow,
} from "./components";

/** Canonical public origin for the links inside transactional email. */
const APP_URL = (process.env.PUBLIC_URL || "https://askrocko.com").replace(/\/+$/, "");

export type ActionEmailTemplate = {
  html: string;
  text: string;
};

function SystemLayout({ children }: { children: React.ReactNode }) {
  return (
    <EmailLayout
      brandName="Rocko"
      logoUrl={waitimoEmailMarkSrc(APP_URL)}
      brandHref={APP_URL}
      footer={
        <>
          You received this email because you have a Rocko account.
          <br />
          &copy; {new Date().getFullYear()} Rocko. All rights reserved. &mdash;{" "}
          <a href={APP_URL} style={{ color: "#999999", textDecoration: "underline" }}>
            askrocko.com
          </a>
        </>
      }
    >
      {children}
    </EmailLayout>
  );
}

function content(text: string) {
  return escapeHtml(text).replace(/\n/g, "<br>");
}

/** Quote card for a message body, preserving its line breaks. */
function Message({ text, size = 13 }: { text: string; size?: number }) {
  return (
    <Card>
      <div
        style={{
          fontFamily: "inherit",
          fontSize: `${size}px`,
          fontWeight: 400,
          lineHeight: 1.6,
          color: "#52525b",
        }}
        dangerouslySetInnerHTML={{ __html: content(text) }}
      />
    </Card>
  );
}

export function buildSignInCodeTemplate(code: string): ActionEmailTemplate {
  const html = renderEmail(
    <SystemLayout>
      <Heading>Confirm your sign-in</Heading>
      <Text>Enter the code below to finish signing in. It is valid for this sign-in only.</Text>
      <Code code={code} />
      <Note>This code expires in 10 minutes.</Note>
      <Note divider>
        If you didn&rsquo;t try to sign in, someone may have your password. Change it immediately
        and review your account activity.
      </Note>
    </SystemLayout>,
  );

  const text = `Confirm your sign-in

Enter the code below to finish signing in. It is valid for this sign-in only.

Code: ${code}

This code expires in 10 minutes.

If you didn't try to sign in, someone may have your password. Change it immediately and review account activity.

- The Rocko team`;

  return { html, text };
}

export function buildEmailVerificationTemplate(code: string): ActionEmailTemplate {
  const html = renderEmail(
    <SystemLayout>
      <Heading>Verify your email address</Heading>
      <Text>Enter the code below to verify your email address and finish setting up your account.</Text>
      <Code code={code} />
      <Note>This code expires in 10 minutes.</Note>
      <Note divider>If you didn&rsquo;t create a Rocko account, you can safely ignore this email.</Note>
    </SystemLayout>,
  );

  const text = `Verify your email address

Enter the code below to verify your email address and finish setting up your account.

Code: ${code}

This code expires in 10 minutes.

If you didn't create a Rocko account, you can safely ignore this email.

- The Rocko team`;

  return { html, text };
}

export function buildPasswordResetTemplate(reset_link: string): ActionEmailTemplate {
  const html = renderEmail(
    <SystemLayout>
      <Heading>Reset your password</Heading>
      <Text>
        We received a request to reset the password for your Rocko account. Click the button
        below to choose a new password.
      </Text>
      <Button href={reset_link}>Reset password</Button>
      <Text>Or copy and paste this link into your browser:</Text>
      <Text size={13}>
        <Link href={reset_link}>{reset_link}</Link>
      </Text>
      <Note>
        This link expires in 1 hour. If you didn&rsquo;t request a password reset, you can safely
        ignore this email &mdash; your password won&rsquo;t change.
      </Note>
    </SystemLayout>,
  );

  const text = `Reset your password

We received a request to reset the password for your Rocko account.

Reset your password: ${reset_link}

This link expires in 1 hour.

If you didn't request a password reset, you can safely ignore this email. Your password won't change.

- The Rocko team`;

  return { html, text };
}

export function buildPasswordChangeCodeTemplate(code: string): ActionEmailTemplate {
  const html = renderEmail(
    <SystemLayout>
      <Heading>Confirm your password change</Heading>
      <Text>Enter the code below to confirm it&rsquo;s you, then choose your new Rocko password.</Text>
      <Code code={code} />
      <Note>This code expires in 10 minutes.</Note>
      <Note divider>
        If you didn&rsquo;t ask to change your password, you can ignore this email &mdash; your
        password stays the same.
      </Note>
    </SystemLayout>,
  );

  const text = `Confirm your password change

Enter the code below to confirm it's you, then choose your new Rocko password.

Code: ${code}

This code expires in 10 minutes.

If you didn't ask to change your password, you can ignore this email. Your password stays the same.

- The Rocko team`;

  return { html, text };
}

export function buildNewDeviceTemplate(
  userName: string,
  userEmail: string,
  deviceInfo: { browser?: string; os?: string; ip?: string; location?: string; time?: string },
): ActionEmailTemplate {
  const browser = deviceInfo.browser || "Unknown browser";
  const os = deviceInfo.os || "Unknown OS";
  const ip = deviceInfo.ip || "Unknown IP";
  const location = deviceInfo.location || "Unknown location";
  const time = deviceInfo.time || new Date().toUTCString();

  const rows: EmailRow[] = [
    { label: "Location", value: location },
    { label: "Time", value: time },
    { label: "Browser", value: browser },
    { label: "Device", value: os },
    { label: "IP", value: ip, mono: true },
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>New sign-in detected</Heading>
      <Text>Hello, {userName}.</Text>
      <Text>
        Your Rocko account <Link href={`mailto:${userEmail}`}>{userEmail}</Link> was recently
        signed in to from a new location, device, or browser:
      </Text>
      <Rows rows={rows} />
      <Text>Don&rsquo;t recognize this activity?</Text>
      <Text>
        <Link href={`${APP_URL}/account/profile`}>Review your account security</Link> and{" "}
        <Link href={`${APP_URL}/account`}>manage your sessions</Link> now.
      </Text>
      <Note>
        This alert triggers when we detect a sign-in from an unrecognized location, device, or
        browser. Common causes: traveling, VPN or Private Relay, or a new browser.
      </Note>
    </SystemLayout>,
  );

  const text = `New sign-in detected

Hello, ${userName}.

Your Rocko account ${userEmail} was recently signed in to from a new location, device, or browser:

Location: ${location}
Time: ${time}
Browser: ${browser}
Device: ${os}
IP: ${ip}

Don't recognize this activity? Review your account security at ${APP_URL}/account/profile

- The Rocko team`;

  return { html, text };
}

export function buildWelcomeTemplate(
  name: string,
  details?: { projectName?: string },
): ActionEmailTemplate {
  const firstName = name.split(" ")[0] || name;

  const html = renderEmail(
    <SystemLayout>
      <Heading>Welcome to Rocko, {firstName}</Heading>
      <Text>
        Your workspace is ready. Create your first waitlist, publish the signup page and share
        the link — new members land in your list, and you can invite them into your community
        when you launch.
      </Text>
      {details?.projectName ? (
        <Card>
          <Text
            muted
            size={11}
            style={{ margin: "0 0 4px", letterSpacing: "0.04em", textTransform: "uppercase" }}
          >
            Workspace
          </Text>
          <Text size={15} style={{ margin: 0, color: "#18181b" }}>
            {details.projectName}
          </Text>
        </Card>
      ) : null}
      <Button href={`${APP_URL}/workspaces/home`}>Open your workspaces</Button>
      <Note>
        Need help getting started? Visit our{" "}
        <Link href={`${APP_URL}/docs`}>documentation</Link> or reply to this email.
      </Note>
    </SystemLayout>,
  );

  const text = `Welcome to Rocko, ${firstName}!

Your workspace${details?.projectName ? ` (${details.projectName})` : ""} is ready to go.

Open your workspaces: ${APP_URL}/workspaces/home

Need help? Visit ${APP_URL}/docs

- The Rocko team`;

  return { html, text };
}

export function buildFirstMemberTemplate(
  ownerName: string,
  projectName: string,
  memberName: string,
  memberEmail: string,
  position: number,
): ActionEmailTemplate {
  const firstName = ownerName.split(" ")[0] || ownerName;
  const displayName = memberName.trim() || memberEmail;

  const rows: EmailRow[] = [
    { label: "Member", value: displayName },
    { label: "Email", value: memberEmail },
    { label: "Position", value: `#${position}` },
    { label: "Workspace", value: projectName },
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>Your first member just joined</Heading>
      <Text>
        Hi {firstName}, someone just confirmed their spot on {projectName}. This is
        the first one &mdash; your list is officially moving.
      </Text>
      <Rows rows={rows} />
      <Button href={`${APP_URL}/workspaces/members`}>See your members</Button>
      <Note>
        This is a one-time milestone email. Future joins appear in your dashboard
        and notifications.
      </Note>
    </SystemLayout>,
  );

  const text = `Your first member just joined

Hi ${firstName}, someone just confirmed their spot on ${projectName}. This is the first one — your list is officially moving.

Member: ${displayName}
Email: ${memberEmail}
Position: #${position}
Workspace: ${projectName}

See your members: ${APP_URL}/workspaces/members

This is a one-time milestone email. Future joins appear in your dashboard and notifications.

- The Rocko team`;

  return { html, text };
}

export function buildWaitlistAutoPausedTemplate(
  ownerName: string,
  projectName: string,
  waitlistName: string,
  maxSignups: number,
  waitlistId: string,
): ActionEmailTemplate {
  const firstName = ownerName.split(" ")[0] || ownerName;
  const cap = maxSignups.toLocaleString();
  const publishHref = `${APP_URL}/workspaces/waitlists/${waitlistId}?tab=publish`;

  const html = renderEmail(
    <SystemLayout>
      <Heading>{waitlistName} hit its signup limit</Heading>
      <Text>
        Hi {firstName}, {waitlistName} reached its cap of {cap} signups, so Rocko paused the
        waitlist automatically. New signups are blocked while it is paused.
      </Text>
      <Rows
        rows={[
          { label: "Waitlist", value: waitlistName },
          { label: "Workspace", value: projectName },
          { label: "Signup cap", value: cap },
        ]}
      />
      <Text>
        Existing members keep their places. You can unpause the waitlist from the Publish tab at
        any time.
      </Text>
      <Button href={publishHref}>Review the waitlist</Button>
      <Note>
        To raise the cap, update the maximum signups in Publish or the WaitBase launch editor.
      </Note>
    </SystemLayout>,
  );

  const text = `${waitlistName} hit its signup limit

Hi ${firstName}, ${waitlistName} reached its cap of ${cap} signups, so Rocko paused the waitlist automatically. New signups are blocked while it is paused.

Waitlist: ${waitlistName}
Workspace: ${projectName}
Signup cap: ${cap}

Existing members keep their places. You can unpause the waitlist from the Publish tab at any time.

Review the waitlist: ${publishHref}

To raise the cap, update the maximum signups in Publish or the WaitBase launch editor.

- The Rocko team`;

  return { html, text };
}

export function buildSubscriptionUpdateTemplate(
  name: string,
  planName: string,
  action: "new" | "cancelled" | "updated",
  billingDate?: string,
): ActionEmailTemplate {
  const firstName = name.split(" ")[0] || name;

  let title: string;
  let bodyText: string;
  let ctaLabel: string;
  let ctaHref: string;

  if (action === "new") {
    title = `You're now on the ${planName} plan`;
    bodyText = `Thanks for subscribing, ${firstName}. Your workspace's ${planName} plan is now active and all features are available.`;
    ctaLabel = "Manage subscription";
    ctaHref = `${APP_URL}/workspaces/configure/billing`;
  } else if (action === "cancelled") {
    title = "Your subscription has been cancelled";
    bodyText = `Hi ${firstName}, your Rocko subscription has been cancelled. You'll continue to have access to ${planName} features until the end of your current billing period.`;
    ctaLabel = "Reactivate subscription";
    ctaHref = `${APP_URL}/workspaces/configure/billing`;
  } else {
    title = `Your plan has been updated to ${planName}`;
    bodyText = `Hi ${firstName}, your workspace's Rocko subscription has been updated to the ${planName} plan.`;
    ctaLabel = "View billing details";
    ctaHref = `${APP_URL}/workspaces/configure/billing`;
  }

  const rows: EmailRow[] = [
    { label: "Plan", value: planName },
    { label: "Status", value: action === "cancelled" ? "Cancelled" : "Active" },
    ...(billingDate
      ? [
          {
            label: action === "cancelled" ? "Access until" : "Next billing date",
            value: billingDate,
          },
        ]
      : []),
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>{title}</Heading>
      <Text>{bodyText}</Text>
      <Rows rows={rows} />
      <Button href={ctaHref}>{ctaLabel}</Button>
      <Note>
        Questions about your billing? <Link href={`${APP_URL}/contact`}>Contact support</Link>.
      </Note>
    </SystemLayout>,
  );

  const text = `${title}

${bodyText}

Plan: ${planName}
Status: ${action === "cancelled" ? "Cancelled" : "Active"}${
    billingDate
      ? `\n${action === "cancelled" ? "Access until" : "Next billing date"}: ${billingDate}`
      : ""
  }

Manage your subscription: ${ctaHref}

- The Rocko team`;

  return { html, text };
}

export function buildAccountDeletionTemplate(name: string, email: string): ActionEmailTemplate {
  const firstName = name.split(" ")[0] || name;

  const html = renderEmail(
    <SystemLayout>
      <Heading>Your account has been deleted</Heading>
      <Text>
        Hi {firstName}, your Rocko account associated with {email} has been permanently deleted.
      </Text>
      <Note>
        If you deleted your account by mistake or believe this was unauthorized, contact us
        immediately at{" "}
        <Link href="mailto:hello@askrocko.com">hello@askrocko.com</Link>.
      </Note>
    </SystemLayout>,
  );

  const text = `Your account has been deleted

Hi ${firstName}, your Rocko account associated with ${email} has been permanently deleted.

If you deleted your account by mistake or believe this was unauthorized, please contact us immediately at hello@askrocko.com.

- The Rocko team`;

  return { html, text };
}

export function buildProjectInviteTemplate(
  invitedByName: string,
  projectName: string,
  inviteUrl: string,
): ActionEmailTemplate {
  const html = renderEmail(
    <SystemLayout>
      <Heading>You&rsquo;ve been invited to {projectName}</Heading>
      <Text>{invitedByName} has invited you to join their workspace on Rocko.</Text>
      <Button href={inviteUrl}>Accept invitation</Button>
      <Text>Or copy and paste this link into your browser:</Text>
      <Text size={13}>
        <Link href={inviteUrl}>{inviteUrl}</Link>
      </Text>
      <Note>
        This invitation expires in 7 days. If you weren&rsquo;t expecting this, you can safely
        ignore this email.
      </Note>
    </SystemLayout>,
  );

  const text = `You've been invited to ${projectName}

${invitedByName} has invited you to join their workspace on Rocko.

Accept invitation: ${inviteUrl}

This invitation expires in 7 days.

- The Rocko team`;

  return { html, text };
}

export function buildMemberAcceptedInviteTemplate(
  projectName: string,
  memberName: string,
  memberEmail: string,
  role: string,
): ActionEmailTemplate {
  const rows: EmailRow[] = [
    { label: "Member", value: `${memberName} <${memberEmail}>` },
    { label: "Role", value: role },
    { label: "Workspace", value: projectName },
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>
        {memberName} joined {projectName}
      </Heading>
      <Text>
        {memberName} has accepted the invitation and is now a member of your workspace.
      </Text>
      <Rows rows={rows} />
      <Note>
        You can review and manage workspace members in your{" "}
        <Link href={`${APP_URL}/workspaces`}>workspace settings</Link>.
      </Note>
    </SystemLayout>,
  );

  const text = `${memberName} joined ${projectName}

${memberName} has accepted the invitation and is now a member of your workspace.

Member: ${memberName} <${memberEmail}>
Role: ${role}
Workspace: ${projectName}

Manage members: ${APP_URL}/workspaces

- The Rocko team`;

  return { html, text };
}

export function buildMemberDeclinedInviteTemplate(
  projectName: string,
  memberName: string,
  memberEmail: string,
): ActionEmailTemplate {
  const rows: EmailRow[] = [
    { label: "Member", value: `${memberName} <${memberEmail}>` },
    { label: "Status", value: "Declined" },
    { label: "Workspace", value: projectName },
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>{memberName} declined the invitation</Heading>
      <Text>
        {memberName} has declined the invitation to join {projectName}. They won&rsquo;t be added
        as a member.
      </Text>
      <Rows rows={rows} />
      <Note>
        You can send them a new invitation from your{" "}
        <Link href={`${APP_URL}/workspaces`}>workspace settings</Link> at any time.
      </Note>
    </SystemLayout>,
  );

  const text = `${memberName} declined the invitation

${memberName} has declined the invitation to join ${projectName}. They won't be added as a member.

Member: ${memberName} <${memberEmail}>
Status: Declined
Workspace: ${projectName}

You can send a new invitation from your workspace settings at any time.

- The Rocko team`;

  return { html, text };
}

export function buildMemberLeftProjectTemplate(
  projectName: string,
  memberName: string,
  memberEmail: string,
  role: string,
): ActionEmailTemplate {
  const rows: EmailRow[] = [
    { label: "Member", value: `${memberName} <${memberEmail}>` },
    { label: "Previous role", value: role },
    { label: "Workspace", value: projectName },
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>
        {memberName} left {projectName}
      </Heading>
      <Text>
        {memberName} has left the workspace and no longer has access to {projectName}.
      </Text>
      <Rows rows={rows} />
      <Note>
        You can review the current members in your{" "}
        <Link href={`${APP_URL}/workspaces`}>workspace settings</Link>.
      </Note>
    </SystemLayout>,
  );

  const text = `${memberName} left ${projectName}

${memberName} has left the workspace and no longer has access to ${projectName}.

Member: ${memberName} <${memberEmail}>
Previous role: ${role}
Workspace: ${projectName}

Review members: ${APP_URL}/workspaces

- The Rocko team`;

  return { html, text };
}

export function buildMemberRemovedTemplate(
  projectName: string,
  memberName: string,
  memberEmail: string,
  removedBy: string,
): ActionEmailTemplate {
  const rows: EmailRow[] = [
    { label: "Member", value: `${memberName} <${memberEmail}>` },
    { label: "Removed by", value: removedBy },
    { label: "Workspace", value: projectName },
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>
        {memberName} was removed from {projectName}
      </Heading>
      <Text>
        {removedBy} has removed {memberName} from {projectName}. They no longer have access to the
        workspace.
      </Text>
      <Rows rows={rows} />
      <Note>
        You can review the current members in your{" "}
        <Link href={`${APP_URL}/workspaces`}>workspace settings</Link>.
      </Note>
    </SystemLayout>,
  );

  const text = `${memberName} was removed from ${projectName}

${removedBy} has removed ${memberName} from ${projectName}. They no longer have access to the workspace.

Member: ${memberName} <${memberEmail}>
Removed by: ${removedBy}
Workspace: ${projectName}

Review members: ${APP_URL}/workspaces

- The Rocko team`;

  return { html, text };
}

export function buildContactConfirmationTemplate(
  name: string,
  subject: string,
  message: string,
): ActionEmailTemplate {
  const firstName = name.split(" ")[0] || name;

  const html = renderEmail(
    <SystemLayout>
      <Heading>Thanks for reaching out, {firstName}</Heading>
      <Text>
        We&rsquo;ve received your message and a member of the Rocko team will get back to you
        within 24 hours.
      </Text>
      <Message text={message} />
      <Note>If you need to add anything, simply reply to this email.</Note>
    </SystemLayout>,
  );

  const text = `Thanks for reaching out, ${firstName}

We've received your message and a member of the Rocko team will get back to you within 24 hours.

Subject: ${subject}

Your message:
${message}

If you need to add anything, simply reply to this email.

- The Rocko team`;

  return { html, text };
}

export function buildContactTeamTemplate(
  name: string,
  email: string,
  subject: string,
  message: string,
): ActionEmailTemplate {
  const rows: EmailRow[] = [
    { label: "Name", value: name },
    { label: "Email", value: email },
    { label: "Subject", value: subject },
  ];

  const html = renderEmail(
    <SystemLayout>
      <Heading>New contact form message</Heading>
      <Rows rows={rows} />
      <Message text={message} />
      <Note>
        Reply directly to <Link href={`mailto:${email}`}>{email}</Link>.
      </Note>
    </SystemLayout>,
  );

  const text = `New contact form message

Name: ${name}
Email: ${email}
Subject: ${subject}

Message:
${message}

- Rocko contact form`;

  return { html, text };
}
