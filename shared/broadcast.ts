import { z } from "zod";
import { workspaceSiteOrigin } from "./public-urls";

export const BROADCAST_STATUSES = ["draft", "scheduled", "sending", "sent"] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];

export const BROADCAST_AUDIENCE_KINDS = ["all", "people"] as const;

export type BroadcastAudiencePerson = {
  id: string;
  name: string | null;
  email: string;
};

export type BroadcastAudience =
  | { kind: "all" }
  | { kind: "people"; people: BroadcastAudiencePerson[] };

export type BroadcastStats = {
  recipients: number;
  opens: number;
  clicks: number;
};

export type Broadcast = {
  id: string;
  subject: string;
  preheader: string;
  headline: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  audience: BroadcastAudience;
  status: BroadcastStatus;
  createdAt: string;
  updatedAt: string;
  scheduledFor: string | null;
  sentAt: string | null;
  stats: BroadcastStats | null;
};

export const BROADCAST_MAX_SUBJECT = 140;
export const BROADCAST_MAX_PREHEADER = 160;
export const BROADCAST_MAX_HEADLINE = 100;
export const BROADCAST_MAX_BODY = 200_000;
export const BROADCAST_MAX_CTA_LABEL = 48;
export const BROADCAST_MAX_CTA_URL = 1_000;
export const BROADCAST_MAX_PEOPLE = 500;

export const DEFAULT_BROADCAST_SUBJECT = "";
export const DEFAULT_BROADCAST_PREHEADER = "";
export const DEFAULT_BROADCAST_HEADLINE = "";
export const DEFAULT_BROADCAST_CTA_LABEL = "Take a look";
export const DEFAULT_BROADCAST_BODY = [
  "<p>Hey {{first_name}},</p>",
  "<p>We've been quiet for a few weeks because we were building. Today we can finally show you what we've been working on at {{workspace_name}}.</p>",
  "<p>You can sign in now, take a look around, and tell us what feels missing. Every reply goes straight to the team.</p>",
].join("");

export function broadcastDefaultCtaUrl(workspaceSlug: string | null | undefined): string {
  const slug = (workspaceSlug ?? "").trim();
  return slug ? workspaceSiteOrigin(slug) : "";
}

export function isBroadcastEditable(status: BroadcastStatus): boolean {
  return status === "draft" || status === "scheduled";
}

export function broadcastAudienceLabel(audience: BroadcastAudience): string {
  if (audience.kind === "all") return "All members";
  if (audience.people.length === 0) return "Select people";
  if (audience.people.length === 1) {
    return audience.people[0].name?.trim() || audience.people[0].email;
  }
  return `${audience.people.length} people`;
}

export function broadcastAudienceCount(
  audience: BroadcastAudience,
  allCount: number | null | undefined,
): number {
  if (audience.kind === "all") return allCount ?? 0;
  return audience.people.length;
}

export function stripBroadcastHtml(value: string): string {
  const spaced = value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, " ");
  if (typeof document === "undefined") return spaced.replace(/<[^>]*>/g, " ");
  const el = document.createElement("div");
  el.innerHTML = spaced;
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function broadcastOpenRate(stats: BroadcastStats | null): number | null {
  if (!stats || stats.recipients <= 0) return null;
  return (stats.opens / stats.recipients) * 100;
}

export function broadcastClickRate(stats: BroadcastStats | null): number | null {
  if (!stats || stats.recipients <= 0) return null;
  return (stats.clicks / stats.recipients) * 100;
}

const audiencePersonSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().max(200).nullable().optional(),
  email: z.string().trim().email().max(320).optional(),
});

export const broadcastAudienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({
    kind: z.literal("people"),
    people: z.array(audiencePersonSchema).max(BROADCAST_MAX_PEOPLE),
  }),
]);

const broadcastFieldsSchema = z.object({
  subject: z.string().max(BROADCAST_MAX_SUBJECT).optional(),
  preheader: z.string().max(BROADCAST_MAX_PREHEADER).optional(),
  headline: z.string().max(BROADCAST_MAX_HEADLINE).optional(),
  bodyHtml: z.string().max(BROADCAST_MAX_BODY).optional(),
  ctaLabel: z.string().max(BROADCAST_MAX_CTA_LABEL).optional(),
  ctaUrl: z.string().max(BROADCAST_MAX_CTA_URL).optional(),
  audience: broadcastAudienceSchema.optional(),
});

export const createBroadcastSchema = broadcastFieldsSchema.extend({
  projectId: z.string().uuid(),
});

export const updateBroadcastSchema = broadcastFieldsSchema;

export const sendBroadcastSchema = z.object({
  scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
});

export type CreateBroadcastInput = z.infer<typeof createBroadcastSchema>;
export type UpdateBroadcastInput = z.infer<typeof updateBroadcastSchema>;
export type SendBroadcastInput = z.infer<typeof sendBroadcastSchema>;
