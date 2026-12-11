/**
 * Public release notes. Shared by the Changelog page and the AI/Markdown
 * rendering so the two can never disagree.
 *
 * `date` is display copy; `dateIso` is the machine-readable date.
 */

export type ReleaseTag = "New" | "Improved" | "Fixed";

export type Release = {
  date: string;
  dateIso: string;
  tag: ReleaseTag;
  title: string;
  body: string;
  points?: string[];
};

/** Stable fragment id so agents and feeds can deep-link a release. */
export function releaseSlug(release: Release): string {
  return `${release.dateIso}-${release.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

export const RELEASES: Release[] = [
  {
    date: "18 Sep 2026",
    dateIso: "2026-09-18",
    tag: "New",
    title: "Choice fields on signup forms",
    body: "Ask people a question on the way in (role, company size, use case) and let them pick from a list. Options are edited one row at a time and render as a proper menu on the published page.",
    points: ["One row per option, no comma wrangling", "Matches your template's corners and colours"],
  },
  {
    date: "4 Sep 2026",
    dateIso: "2026-09-04",
    tag: "Improved",
    title: "Full control over template colours",
    body: "The Colours tab now covers the hero band, the accent and the signup button separately, and the logo is uploaded instead of linked. Dark mode cards finally outline themselves properly.",
    points: ["Separate background, accent and button colours", "Upload a logo (PNG or SVG)"],
  },
  {
    date: "21 Aug 2026",
    dateIso: "2026-08-21",
    tag: "New",
    title: "Ten typefaces for your pages",
    body: "Header and subtext typography are now set independently, with a curated stack of Google fonts that load with the page. Pick a display serif for the headline and keep body copy quiet.",
    points: ["Header and subtext typography split", "Inter, DM Sans, Playfair, Fraunces and more"],
  },
  {
    date: "7 Aug 2026",
    dateIso: "2026-08-07",
    tag: "Fixed",
    title: "Section blocks respect your spacing",
    body: "Adding a section no longer shifts the rest of the page. Headings, lists and footer links all use the same rhythm across Classic and Launch.",
  },
  {
    date: "24 Jul 2026",
    dateIso: "2026-07-24",
    tag: "New",
    title: "Referral rewards",
    body: "Set one rule per reward: bring X confirmed referrals, unlock a queue boost or a coupon code.",
    points: ["Position boosts move members up the queue", "Positions move up five spots per confirmed referral"],
  },
  {
    date: "10 Jul 2026",
    dateIso: "2026-07-10",
    tag: "Improved",
    title: "A faster editor preview",
    body: "The live preview now keeps your scroll position while you edit, and publishing is one toggle with an instant status check.",
  },
];
