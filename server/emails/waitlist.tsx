import React from "react";
import type { WaitlistConfirmRewards } from "@shared/waitlist";
import {
  rewardProgressLabel,
  rewardUnlockLabel,
  rewardUnlocked,
} from "@shared/rewards";
import {
  Button,
  Card,
  Code,
  EmailLayout,
  Heading,
  Link,
  Note,
  Text,
  renderEmail,
} from "./components";

export type WaitlistEmail = {
  subject: string;
  html: string;
  text: string;
};

function Rewards({ payload }: { payload: WaitlistConfirmRewards }) {
  const { rewards, referralCount } = payload;
  if (rewards.length === 0) return null;
  return (
    <Card>
      <span
        style={{
          display: "block",
          fontFamily: "inherit",
          fontSize: "11px",
          fontWeight: 400,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          color: "#71717a",
        }}
      >
        Referral rewards
      </span>
      <Text muted size={13} style={{ margin: "6px 0 12px" }}>
        You&rsquo;ve brought {referralCount} confirmed referral
        {referralCount === 1 ? "" : "s"} so far.
      </Text>
      {rewards.map((reward, index) => {
        const unlocked = rewardUnlocked(reward, referralCount);
        return (
          <div
            key={reward.id}
            style={{
              borderTop: index === 0 ? "1px solid #eaeaea" : "1px solid #eaeaea",
              padding: "10px 0",
            }}
          >
            <Text size={13} style={{ margin: 0, color: unlocked ? "#18181b" : "#71717a" }}>
              {reward.title}
            </Text>
            {reward.description ? (
              <Text muted size={12} style={{ margin: "2px 0 0" }}>
                {reward.description}
              </Text>
            ) : null}
            {unlocked && reward.code ? (
              <Text muted size={12} style={{ margin: "2px 0 0" }}>
                Code: {reward.code}
              </Text>
            ) : null}
            {unlocked && reward.url ? (
              <Text size={12} style={{ margin: "2px 0 0" }}>
                <Link href={reward.url}>Redeem reward</Link>
              </Text>
            ) : null}
            <Text
              size={11.5}
              style={{ margin: "3px 0 0", color: unlocked ? "#16a34a" : "#a1a1aa" }}
            >
              {unlocked
                ? "Unlocked"
                : rewardProgressLabel(referralCount, reward.referrals)}
            </Text>
          </div>
        );
      })}
    </Card>
  );
}

export function buildWaitlistConfirmationEmail({
  brandName,
  waitlistName,
  code,
  expiresHours,
  logoUrl,
}: {
  brandName: string;
  waitlistName: string;
  code: string;
  accent?: string;
  expiresHours: number;
  logoUrl?: string | null;
}): WaitlistEmail {
  const brand = brandName || waitlistName || "Rocko";
  const subject = `Verify your email for ${waitlistName}`;
  const node = (
    <EmailLayout
      brandName={brand}
      logoUrl={logoUrl}
      footer={
        <>
          You received this because this address was used to join {waitlistName}. If that
          wasn&rsquo;t you, you can ignore this email.
        </>
      }
    >
      <Heading>Verify your email</Heading>
      <Text>Enter this code on the {waitlistName} page to finish joining.</Text>
      <Code code={code} />
      <Note>This code expires in {expiresHours} hours.</Note>
      <Note divider>
        If you didn&rsquo;t request this, nothing happens until you confirm.
      </Note>
    </EmailLayout>
  );
  const text = `Verify your email

Enter this code on the ${waitlistName} page to finish joining.

Code: ${code}

This code expires in ${expiresHours} hours.

If you didn't request this, nothing happens until you confirm.`;
  return { subject, html: renderEmail(node), text };
}

export function buildWaitlistConfirmedEmail({
  brandName,
  waitlistName,
  headline,
  body,
  subject,
  footerNote,
  referralUrl,
  unsubscribeUrl,
  rewards,
  logoUrl,
}: {
  brandName: string;
  waitlistName: string;
  headline: string;
  body: string;
  subject?: string;
  footerNote?: string;
  referralUrl: string;
  accent?: string;
  unsubscribeUrl: string;
  rewards?: WaitlistConfirmRewards | null;
  logoUrl?: string | null;
}): WaitlistEmail {
  const brand = brandName || waitlistName || "Rocko";
  const resolvedSubject = subject?.trim() || `You're on the list for ${waitlistName}`;
  const resolvedHeadline = headline || "You're on the list";
  const resolvedBody =
    body || "Your email is verified and your spot is saved. We'll email you when your invite is ready.";
  const node = (
    <EmailLayout
      brandName={brand}
      logoUrl={logoUrl}
      footer={
        <>
          {footerNote?.trim() || `You're on the list for ${waitlistName}`}.{" "}
          <Link href={unsubscribeUrl}>Unsubscribe</Link> at any time.
        </>
      }
    >
      <Heading>{resolvedHeadline}</Heading>
      <Text>{resolvedBody}</Text>
      {rewards ? <Rewards payload={rewards} /> : null}
      <Text muted size={13}>
        Share your link. Every confirmed referral moves you up five spots.
      </Text>
      <Card>
        <Text size={12} style={{ margin: 0 }}>
          <Link href={referralUrl} />
        </Text>
      </Card>
    </EmailLayout>
  );

  const rewardsText =
    rewards && rewards.rewards.length > 0
      ? `\nReferral rewards (${rewards.referralCount} confirmed referral${
          rewards.referralCount === 1 ? "" : "s"
        } so far):\n${rewards.rewards
          .map((reward) => {
            const unlocked = rewardUnlocked(reward, rewards.referralCount);
            const code = unlocked && reward.code ? `, code ${reward.code}` : "";
            return `- ${reward.title} (${rewardUnlockLabel(reward.referrals)}), ${
              unlocked ? `unlocked${code}` : "locked"
            }`;
          })
          .join("\n")}\n`
      : "";

  const text = `${resolvedHeadline}

${resolvedBody}
${rewardsText}
Share your link. Every confirmed referral moves you up five spots:
${referralUrl}

Unsubscribe: ${unsubscribeUrl}`;
  return { subject: resolvedSubject, html: renderEmail(node), text };
}

export function buildWaitlistUnsubscribedEmail({
  brandName,
  waitlistName,
  joinUrl,
  logoUrl,
}: {
  brandName: string;
  waitlistName: string;
  accent?: string;
  joinUrl: string;
  logoUrl?: string | null;
}): WaitlistEmail {
  const brand = brandName || waitlistName || "Rocko";
  const node = (
    <EmailLayout
      brandName={brand}
      logoUrl={logoUrl}
      footer={<>Sent because you unsubscribed from {waitlistName}.</>}
    >
      <Heading>You&rsquo;re off the list</Heading>
      <Text>
        We removed you from {waitlistName}. You won&rsquo;t receive any more emails about it.
      </Text>
      <Text>Changed your mind? You can join again at any time.</Text>
      <Button href={joinUrl}>Rejoin the waitlist</Button>
    </EmailLayout>
  );
  const text = `You're off the list

We removed you from ${waitlistName}. You won't receive any more emails about it.

Changed your mind? Join again: ${joinUrl}`;
  return { subject: "You're off the waitlist", html: renderEmail(node), text };
}
