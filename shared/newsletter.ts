import type { FeaturedLaunch } from "./featured";
import { publicLaunchUrl } from "./public-urls";

export type StackNewsletterFrequency = "daily" | "weekly";

export type StackNewsletterTemplate = {
  subject: string;
  preview: string;
  html: string;
  text: string;
};

const DAY_MS = 86_400_000;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function launchUrl(launch: FeaturedLaunch): string {
  return publicLaunchUrl(launch.id);
}

function byNewest(a: FeaturedLaunch, b: FeaturedLaunch): number {
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

function byVotes(a: FeaturedLaunch, b: FeaturedLaunch): number {
  return b.votes - a.votes || b.joined - a.joined || byNewest(a, b);
}

function withinDays(launch: FeaturedLaunch, now: Date, days: number): boolean {
  return now.getTime() - new Date(launch.createdAt).getTime() <= days * DAY_MS;
}

function closingSoon(launches: FeaturedLaunch[]): FeaturedLaunch[] {
  return launches
    .filter(
      (launch) =>
        launch.usersNeeded > 0 &&
        launch.joined < launch.usersNeeded &&
        launch.usersNeeded - launch.joined <= 100,
    )
    .sort(byNewest)
    .slice(0, 3);
}

function rowHtml(launch: FeaturedLaunch, index: number): string {
  const url = launchUrl(launch);
  return `
    <tr>
      <td style="padding:14px 0;border-bottom:1px solid #e7e4e1;">
        <div style="font-size:11px;font-weight:600;color:#a6a09c;letter-spacing:.08em;text-transform:uppercase;">${String(index + 1).padStart(2, "0")}</div>
        <a href="${url}" style="display:inline-block;margin-top:4px;font-size:15px;font-weight:600;color:#1a1817;text-decoration:none;">${escapeHtml(launch.title || launch.waitlistName)}</a>
        <div style="margin-top:3px;font-size:12.5px;line-height:1.55;color:#7d7772;">${escapeHtml(launch.workspaceName)} · ${escapeHtml(launch.waitlistName)}</div>
        <div style="margin-top:4px;font-size:13px;line-height:1.6;color:#5f5a56;">${escapeHtml(launch.description || launch.title)}</div>
        <div style="margin-top:8px;font-size:11.5px;font-weight:500;color:#a6a09c;">${launch.votes.toLocaleString()} upvotes · ${launch.joined.toLocaleString()} joined</div>
      </td>
    </tr>`;
}

function section(title: string, launches: FeaturedLaunch[]): string {
  if (launches.length === 0) return "";
  return `
    <tr><td style="padding:22px 0 4px;"><div style="font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#a6a09c;">${escapeHtml(title)}</div></td></tr>
    ${launches.map((launch, index) => rowHtml(launch, index)).join("")}`;
}

function textSection(title: string, launches: FeaturedLaunch[]): string {
  if (launches.length === 0) return "";
  const rows = launches.map(
    (launch, index) =>
      `${index + 1}. ${launch.title || launch.waitlistName} — ${launch.workspaceName} / ${launch.waitlistName}
` +
      `${launch.description || launch.title}
` +
      `${launch.votes} upvotes · ${launch.joined} joined
` +
      `${launchUrl(launch)}`,
  );
  return `${title}

${rows.join("\n\n")}`;
}

function frame(input: {
  subject: string;
  preview: string;
  intro: string;
  sections: string;
  textSections: string;
  footer: string;
}): StackNewsletterTemplate {
  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f7f5f2;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f5f2;">
<tr><td align="center" style="padding:28px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e7e4e1;border-radius:12px;padding:0 24px;font-family:Inter,Arial,sans-serif;">
<tr><td style="padding:26px 0 0;font-size:12px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#2E933C;">WaitBase</td></tr>
<tr><td style="padding:8px 0 0;"><h1 style="margin:0;font-size:26px;line-height:1.2;font-weight:600;color:#1a1817;">${escapeHtml(input.subject)}</h1></td></tr>
<tr><td style="padding:8px 0 4px;font-size:14px;line-height:1.65;color:#7d7772;">${escapeHtml(input.intro)}</td></tr>
${input.sections}
<tr><td style="padding:24px 0 28px;font-size:11.5px;line-height:1.6;color:#a6a09c;">${escapeHtml(input.footer)}</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    input.subject,
    "",
    input.intro,
    "",
    input.textSections,
    input.footer,
  ].filter(Boolean).join("\n\n");

  return {
    subject: input.subject,
    preview: input.preview,
    html,
    text,
  };
}

export function buildDailyStackNewsletter(
  launches: FeaturedLaunch[],
  now = new Date(),
): StackNewsletterTemplate {
  const newest = [...launches].sort(byNewest).slice(0, 10);
  const weekRecap = [...launches].filter((launch) => withinDays(launch, now, 7)).sort(byVotes).slice(0, 5);
  const closing = closingSoon(launches);
  const isFriday = now.getDay() === 5;
  const date = now.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const dailySections = [
    ["New launches", newest] as const,
    ["Closing soon", closing] as const,
    ...(isFriday ? [["Week recap", weekRecap] as const] : []),
  ];
  const sections = dailySections.map(([title, items]) => section(title, items)).join("");
  const textSections = dailySections
    .map(([title, items]) => textSection(title, items))
    .filter(Boolean)
    .join("\n\n");

  return frame({
    subject: `Today on WaitBase — ${date}`,
    preview: "The newest early-access launches on WaitBase.",
    intro: "The newest products and early-access launches, before they go public.",
    sections,
    textSections,
    footer: "You are receiving this because you subscribed to the WaitBase daily newsletter.",
  });
}

export function buildWeeklyStackNewsletter(
  launches: FeaturedLaunch[],
  now = new Date(),
): StackNewsletterTemplate {
  const week = launches.filter((launch) => withinDays(launch, now, 7));
  const top = [...week].sort(byVotes).slice(0, 10);
  const date = now.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const sections = section("Top 10 this week", top);
  const textSections = textSection("Top 10 this week", top);

  return frame({
    subject: `This week on WaitBase — ${date}`,
    preview: "The top 10 launches of the week on WaitBase.",
    intro: "The launches WaitBase readers upvoted most this week.",
    sections,
    textSections,
    footer: "You are receiving this because you subscribed to the WaitBase weekly newsletter.",
  });
}

export function buildStackNewsletter(
  frequency: StackNewsletterFrequency,
  launches: FeaturedLaunch[],
  now = new Date(),
): StackNewsletterTemplate {
  return frequency === "daily"
    ? buildDailyStackNewsletter(launches, now)
    : buildWeeklyStackNewsletter(launches, now);
}
