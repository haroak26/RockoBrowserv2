import React from "react";
import { stripHtml } from "../emailTemplates";
import {
  Button,
  EmailLayout,
  Heading,
  Link,
  Text,
  WAITIMO_POWERED_BY_TEXT,
  renderEmail,
} from "./components";

export type BroadcastEmail = {
  subject: string;
  html: string;
  text: string;
};

function safeUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function buildBroadcastEmail({
  brandName,
  logoUrl,
  brandHref,
  subject,
  headline,
  bodyHtml,
  ctaLabel,
  ctaUrl,
  unsubscribeUrl,
  hideBranding,
}: {
  brandName: string;
  logoUrl?: string | null;
  brandHref?: string | null;
  subject: string;
  headline: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  unsubscribeUrl: string;
  hideBranding?: boolean;
}): BroadcastEmail {
  const brand = brandName.trim() || "Your workspace";
  const resolvedHeadline = headline.trim() || subject.trim() || "A note from the team";
  const actionUrl = safeUrl(ctaUrl);
  const showAction = Boolean(ctaLabel.trim() && actionUrl);

  const node = (
    <EmailLayout
      brandName={brand}
      logoUrl={logoUrl}
      brandHref={brandHref}
      showPoweredBy={!hideBranding}
      footer={
        <>
          You&rsquo;re receiving this because you joined {brand}.{" "}
          <Link href={unsubscribeUrl}>Unsubscribe</Link> at any time.
        </>
      }
    >
      <Heading>{resolvedHeadline}</Heading>
      <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />
      {showAction && actionUrl ? <Button href={actionUrl}>{ctaLabel.trim()}</Button> : null}
      <Text muted size={13} style={{ margin: "8px 0 16px" }}>
        Talk soon,
        <br />
        The {brand} team
      </Text>
    </EmailLayout>
  );

  const plainBody = stripHtml(bodyHtml);
  const text = [
    resolvedHeadline,
    plainBody,
    showAction && actionUrl ? `${ctaLabel.trim()}: ${actionUrl}` : "",
    `Talk soon,\nThe ${brand} team`,
    `Unsubscribe: ${unsubscribeUrl}`,
    hideBranding ? "" : WAITIMO_POWERED_BY_TEXT,
  ]
    .filter((part) => Boolean(part && part.trim()))
    .join("\n\n");

  return {
    subject: subject.trim() || resolvedHeadline,
    html: renderEmail(node),
    text,
  };
}
