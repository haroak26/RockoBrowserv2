import test from "node:test";
import assert from "node:assert/strict";
import { buildMemberCredentialsEmail } from "../lib/member/emails";
import { buildCommunityWelcomeEmail } from "../lib/community/emails";
import { buildBroadcastEmail } from "../emails/broadcast";

test("member and broadcast emails carry project attribution unless branding is hidden", () => {
  const memberVisible = buildMemberCredentialsEmail({
    communityName: "Acme Builders",
    signInUrl: "https://acme.askrocko.site/auth",
    email: "ada@example.com",
    password: "temp-password",
    magicUrl: "https://acme.askrocko.site/api/communities/acme/member/magic?token=x",
    expiresMinutes: 30,
  });
  assert.match(memberVisible.html, /Powered By/);
  assert.match(memberVisible.html, /Rocko/);
  assert.match(memberVisible.text, /Powered By Rocko/);

  const memberHidden = buildMemberCredentialsEmail({
    communityName: "Acme Builders",
    signInUrl: "https://acme.askrocko.site/auth",
    email: "ada@example.com",
    password: "temp-password",
    magicUrl: "https://acme.askrocko.site/api/communities/acme/member/magic?token=x",
    expiresMinutes: 30,
    hideBranding: true,
  });
  assert.doesNotMatch(memberHidden.html, /Powered By/);
  assert.doesNotMatch(memberHidden.text, /Powered By Rocko/);

  const communityVisible = buildCommunityWelcomeEmail({
    communityName: "Acme Builders",
    subject: "Welcome",
    body: "Hi there",
    communityUrl: "https://acme.askrocko.site/c/acme",
  });
  assert.match(communityVisible.html, /Powered By/);

  const broadcast = buildBroadcastEmail({
    brandName: "Acme Builders",
    subject: "A small update",
    preheader: "What's new",
    headline: "Hello",
    bodyHtml: "<p>News</p>",
    ctaLabel: "Open",
    ctaUrl: "https://acme.askrocko.site",
    unsubscribeUrl: "https://acme.askrocko.site/unsubscribe?token=x",
  });
  assert.match(broadcast.html, /Powered By/);
  assert.match(broadcast.text, /Powered By Rocko/);

  const broadcastHidden = buildBroadcastEmail({
    brandName: "Acme Builders",
    subject: "A small update",
    preheader: "What's new",
    headline: "Hello",
    bodyHtml: "<p>News</p>",
    ctaLabel: "Open",
    ctaUrl: "https://acme.askrocko.site",
    unsubscribeUrl: "https://acme.askrocko.site/unsubscribe?token=x",
    hideBranding: true,
  });
  assert.doesNotMatch(broadcastHidden.html, /Powered By/);
  assert.doesNotMatch(broadcastHidden.text, /Powered By Rocko/);
});
