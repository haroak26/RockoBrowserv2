import { RELEASES, releaseSlug } from "./releases";
import { SITE_NAME, SITE_TAGLINE, SITE_URL } from "./seo";

/*
 * RSS 2.0 feed for the public changelog. Feeds are easy for agents and
 * monitoring tools to poll, and give every release a stable canonical URL.
 */

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function rfc822(dateIso: string): string {
  return new Date(`${dateIso}T09:00:00Z`).toUTCString();
}

export function changelogFeed(): string {
  const latest = RELEASES[0]?.dateIso ?? "2026-01-01";
  const items = RELEASES.map((release) => {
    const url = `${SITE_URL}/changelog#${releaseSlug(release)}`;
    const description = [release.body, ...(release.points ?? [])].join(" ");
    return [
      "    <item>",
      `      <title>${escapeXml(release.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <pubDate>${rfc822(release.dateIso)}</pubDate>`,
      `      <category>${escapeXml(release.tag)}</category>`,
      `      <description>${escapeXml(description)}</description>`,
      "    </item>",
    ].join("\n");
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${SITE_NAME} changelog</title>`,
    `    <link>${SITE_URL}/changelog</link>`,
    `    <description>${escapeXml(`Product updates from ${SITE_NAME}: ${SITE_TAGLINE}.`)}</description>`,
    "    <language>en-gb</language>",
    `    <lastBuildDate>${rfc822(latest)}</lastBuildDate>`,
    `    <atom:link href="${SITE_URL}/feed.xml" rel="self" type="application/rss+xml" />`,
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
