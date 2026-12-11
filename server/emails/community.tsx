import React from "react";
import {
  Button,
  Card,
  EmailLayout,
  Heading,
  Link,
  Note,
  Paragraphs,
  PillLink,
  Rows,
  Text,
  WAITIMO_POWERED_BY_TEXT,
  renderEmail,
} from "./components";
import type { WaitlistEmail } from "./waitlist";

function renderCommunityTokens(
  template: string,
  values: { name?: string | null; communityName: string; communityUrl: string },
): string {
  return template
    .replace(/\{\{\s*name\s*\}\}/gi, values.name?.trim() || "there")
    .replace(/\{\{\s*community_name\s*\}\}/gi, values.communityName)
    .replace(/\{\{\s*community_url\s*\}\}/gi, values.communityUrl);
}

export function buildCommunityWelcomeEmail({
  brandName,
  communityName,
  subject,
  body,
  communityUrl,
  communityDescription,
  memberName,
  memberEmail,
  memberPassword,
  signInUrl,
  referralUrl,
  unsubscribeUrl,
  logoUrl,
  actionUrl,
  actionLabel,
  actionIsMagic = false,
  headline,
  hideBranding,
}: {
  brandName?: string;
  communityName: string;
  subject: string;
  body: string;
  communityUrl: string;
  /** Short public description shown under the welcome heading. */
  communityDescription?: string | null;
  memberName?: string | null;
  memberEmail?: string | null;
  /** Temporary password created alongside the account, when one is available. */
  memberPassword?: string | null;
  signInUrl?: string | null;
  referralUrl?: string | null;
  accent?: string;
  unsubscribeUrl?: string | null;
  logoUrl?: string | null;
  actionUrl?: string | null;
  actionLabel?: string | null;
  /** The action URL is a single-use magic sign-in link. */
  actionIsMagic?: boolean;
  /** Overrides the default "Welcome to <community>" heading. */
  headline?: string | null;
  hideBranding?: boolean;
}): WaitlistEmail {
  const resolvedSubject = renderCommunityTokens(subject, {
    name: memberName,
    communityName,
    communityUrl,
  });
  const resolvedBody = renderCommunityTokens(body, {
    name: memberName,
    communityName,
    communityUrl,
  });
  const description = communityDescription?.trim();
  const signIn = signInUrl || communityUrl;
  const action = actionUrl || signIn;
  const rows = [
    memberEmail ? { label: "Email", value: memberEmail, mono: true } : null,
    memberPassword ? { label: "Password", value: memberPassword, mono: true } : null,
  ].filter((row): row is NonNullable<typeof row> => Boolean(row));

  const node = (
    <EmailLayout
      brandName={brandName || communityName || "Rocko"}
      logoUrl={logoUrl}
      showPoweredBy={!hideBranding}
      footer={
        <>
          You received this because you joined {communityName}.
          {unsubscribeUrl ? (
            <>
              {" "}
              <Link href={unsubscribeUrl}>Unsubscribe</Link> at any time.
            </>
          ) : null}
        </>
      }
    >
      <Heading>{headline?.trim() || `Welcome to ${communityName}`}</Heading>
      {description ? <Text muted>{description}</Text> : null}
      <Paragraphs text={resolvedBody} />
      <Button href={action}>{actionLabel || `Sign in to ${communityName}`}</Button>
      {rows.length ? <Rows rows={rows} /> : null}
      {signInUrl || referralUrl ? (
        <div style={{ margin: "2px 0 18px" }}>
          {signInUrl ? <PillLink href={signInUrl}>Sign-in page</PillLink> : null}
          {referralUrl ? <PillLink href={referralUrl}>Referral link</PillLink> : null}
        </div>
      ) : null}
      {memberPassword ? (
        <Note>
          This is a temporary password. You can keep it, or set your own later from the
          sign-in page.
        </Note>
      ) : null}
      {referralUrl ? (
        <Text muted size={13}>
          Invite friends with your referral link. Every confirmed referral moves you up five
          spots on the waitlist.
        </Text>
      ) : null}
      {actionUrl && actionIsMagic ? (
        <Note>This sign-in link is single use and expires shortly. You can request a new one from the sign-in page.</Note>
      ) : null}
    </EmailLayout>
  );

  const detailsText = [
    memberEmail ? `Email: ${memberEmail}` : "",
    memberPassword ? `Password: ${memberPassword}` : "",
    signInUrl ? `Sign in: ${signInUrl}` : "",
    referralUrl ? `Referral link: ${referralUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const text = `${resolvedSubject}

${description ? `${description}\n\n` : ""}${resolvedBody}

${actionLabel || `Sign in to ${communityName}`}: ${action}
${detailsText ? `\n${detailsText}\n` : ""}${unsubscribeUrl ? `\nUnsubscribe: ${unsubscribeUrl}` : ""}${hideBranding ? "" : `\n\n${WAITIMO_POWERED_BY_TEXT}`}`;

  return { subject: resolvedSubject, html: renderEmail(node), text };
}

export function buildCommunityAnnouncementEmail({
  brandName,
  communityName,
  title,
  linkLabel,
  linkUrl,
  communityUrl,
  unsubscribeUrl,
  logoUrl,
  hideBranding,
}: {
  brandName?: string;
  communityName: string;
  title: string;
  linkLabel?: string | null;
  linkUrl?: string | null;
  communityUrl: string;
  accent?: string;
  unsubscribeUrl?: string | null;
  logoUrl?: string | null;
  hideBranding?: boolean;
}): WaitlistEmail {
  const linkText = linkLabel?.trim() || "Read more";
  const node = (
    <EmailLayout
      brandName={brandName || communityName || "Rocko"}
      logoUrl={logoUrl}
      showPoweredBy={!hideBranding}
      footer={
        <>
          You received this because you&rsquo;re a member of {communityName}.
          {unsubscribeUrl ? (
            <>
              {" "}
              <Link href={unsubscribeUrl}>Unsubscribe</Link> at any time.
            </>
          ) : null}
        </>
      }
    >
      <Heading>{title}</Heading>
      {linkUrl ? (
        <Text>
          <Link href={linkUrl}>{linkText}</Link>
        </Text>
      ) : null}
      <Button href={communityUrl}>Open {communityName}</Button>
    </EmailLayout>
  );

  const text = `${title}${linkUrl ? `\n\n${linkText}: ${linkUrl}` : ""}\n\nOpen ${communityName}: ${communityUrl}${
    unsubscribeUrl ? `\n\nUnsubscribe: ${unsubscribeUrl}` : ""
  }${hideBranding ? "" : `\n\n${WAITIMO_POWERED_BY_TEXT}`}`;

  return { subject: title, html: renderEmail(node), text };
}

export function buildCommunityRejectedEmail({
  brandName,
  communityName,
  reason,
  logoUrl,
  hideBranding,
}: {
  brandName?: string;
  communityName: string;
  reason?: string | null;
  accent?: string;
  logoUrl?: string | null;
  hideBranding?: boolean;
}): WaitlistEmail {
  const trimmedReason = reason?.trim();
  const node = (
    <EmailLayout
      brandName={brandName || communityName || "Rocko"}
      logoUrl={logoUrl}
      showPoweredBy={!hideBranding}
      footer={<>You received this because you asked to join {communityName}.</>}
    >
      <Heading>Your request to join {communityName}</Heading>
      <Text>
        Thanks for your interest. {communityName} isn&rsquo;t able to offer you access right now.
      </Text>
      {trimmedReason ? (
        <Card>
          <Text muted size={12.5} style={{ margin: "0 0 4px" }}>
            Reason
          </Text>
          <Text size={13.5} style={{ margin: 0 }}>
            {trimmedReason}
          </Text>
        </Card>
      ) : null}
      <Text muted size={13}>
        You&rsquo;re still on the waitlist, and we&rsquo;ll let you know if anything changes.
      </Text>
    </EmailLayout>
  );

  const text = `Your request to join ${communityName}

Thanks for your interest. ${communityName} isn't able to offer you access right now.
${trimmedReason ? `\nReason: ${trimmedReason}\n` : ""}
You're still on the waitlist, and we'll let you know if anything changes.${hideBranding ? "" : `\n\n${WAITIMO_POWERED_BY_TEXT}`}`;

  return { subject: `Your request to join ${communityName}`, html: renderEmail(node), text };
}
