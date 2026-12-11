import React from "react";
import {
  Button,
  EmailLayout,
  Heading,
  Note,
  Rows,
  Text,
  WAITIMO_POWERED_BY_TEXT,
  renderEmail,
} from "./components";
import type { WaitlistEmail } from "./waitlist";

/**
 * Member sign-in mail. Every account belongs to one community, so the copy
 * names that community and links to its own sign-in page, never to a shared
 * portal or another board. Styled with the same quiet system chrome as every
 * other mail.
 */

export function buildMemberCredentialsEmail({
  communityName,
  signInUrl,
  email,
  password,
  magicUrl,
  expiresMinutes,
  hideBranding,
}: {
  communityName: string;
  signInUrl: string;
  email: string;
  password: string;
  magicUrl: string;
  expiresMinutes: number;
  accent?: string;
  hideBranding?: boolean;
}): WaitlistEmail {
  const node = (
    <EmailLayout
      brandName={communityName}
      showPoweredBy={!hideBranding}
      footer={
        <>
          You received this because you confirmed your email for {communityName}. Keep these
          details private.
        </>
      }
    >
      <Heading>You&rsquo;re in, here&rsquo;s how to sign in to {communityName}</Heading>
      <Text>
        Your member account for {communityName} is ready. These details only work on this
        community&rsquo;s board.
      </Text>
      <Rows
        rows={[
          { label: "Email", value: email, mono: true },
          { label: "Temporary password", value: password, mono: true },
        ]}
      />
      <Button href={signInUrl}>Sign in to {communityName}</Button>
      <Text size={13} style={{ color: "#52525b" }}>
        You&rsquo;ll choose your own password the first time you sign in.
      </Text>
      <Text size={13} style={{ color: "#52525b" }}>
        Prefer not to type a password?
      </Text>
      <Button href={magicUrl}>Use a magic link</Button>
      <Note>
        The magic link signs you straight in and expires in {expiresMinutes} minutes. You can
        always request a new one.
      </Note>
    </EmailLayout>
  );

  const text = `You're in, here's how to sign in to ${communityName}

Your member account for ${communityName} is ready. These details only work on this community's board.

Email: ${email}
Temporary password: ${password}

You'll choose your own password the first time you sign in.

Sign in: ${signInUrl}
Magic link (expires in ${expiresMinutes} minutes): ${magicUrl}

Keep these details private.${hideBranding ? "" : `\n\n${WAITIMO_POWERED_BY_TEXT}`}`;

  return {
    subject: `Your ${communityName} sign-in details`,
    html: renderEmail(node),
    text,
  };
}

export function buildMemberMagicLinkEmail({
  communityName,
  email,
  magicUrl,
  expiresMinutes,
  hideBranding,
}: {
  communityName: string;
  email: string;
  magicUrl: string;
  expiresMinutes: number;
  accent?: string;
  hideBranding?: boolean;
}): WaitlistEmail {
  const node = (
    <EmailLayout
      brandName={communityName}
      showPoweredBy={!hideBranding}
      footer={<>Sent because a sign-in link was requested for {communityName}.</>}
    >
      <Heading>Your {communityName} sign-in link</Heading>
      <Text>
        Use the button below to sign in to {communityName} as {email}. No password needed.
      </Text>
      <Button href={magicUrl}>Open {communityName}</Button>
      <Note>
        This link expires in {expiresMinutes} minutes and can only be used once. If you didn&rsquo;t
        ask for it, you can ignore this email.
      </Note>
    </EmailLayout>
  );

  const text = `Your ${communityName} sign-in link

Sign in to ${communityName} as ${email}: ${magicUrl}

This link expires in ${expiresMinutes} minutes and can only be used once. If you didn't ask for it, ignore this email.${hideBranding ? "" : `\n\n${WAITIMO_POWERED_BY_TEXT}`}`;

  return {
    subject: `Your ${communityName} sign-in link`,
    html: renderEmail(node),
    text,
  };
}

export function buildMemberPasswordResetEmail({
  communityName,
  email,
  resetUrl,
  expiresMinutes,
  hideBranding,
}: {
  communityName: string;
  email: string;
  resetUrl: string;
  expiresMinutes: number;
  accent?: string;
  hideBranding?: boolean;
}): WaitlistEmail {
  const node = (
    <EmailLayout
      brandName={communityName}
      showPoweredBy={!hideBranding}
      footer={
        <>Sent because a password reset was requested for your {communityName} account.</>
      }
    >
      <Heading>Reset your {communityName} password</Heading>
      <Text>
        Choose a new password for {email} on {communityName}. This only changes your login for
        this community.
      </Text>
      <Button href={resetUrl}>Choose a new password</Button>
      <Note>
        This link expires in {expiresMinutes} minutes and can only be used once. If you didn&rsquo;t
        ask for it, you can ignore this email, your password stays the same.
      </Note>
    </EmailLayout>
  );

  const text = `Reset your ${communityName} password

Choose a new password for ${email} on ${communityName}: ${resetUrl}

This link only changes your login for ${communityName}. It expires in ${expiresMinutes} minutes and can only be used once. If you didn't ask for it, ignore this email, your password stays the same.${hideBranding ? "" : `\n\n${WAITIMO_POWERED_BY_TEXT}`}`;

  return {
    subject: `Reset your ${communityName} password`,
    html: renderEmail(node),
    text,
  };
}
