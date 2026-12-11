import { z } from "zod";

export const COMMUNITY_MAX_ATTACHMENTS = 8;
export const COMMUNITY_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const COMMUNITY_MAX_POST_TITLE = 140;
export const COMMUNITY_MAX_POST_BODY = 4000;

/**
 * A file uploaded alongside a community post or comment. Stored in object
 * storage and referenced by its public `/api/objects/...` URL.
 */
export type CommunityAttachment = {
  name: string;
  url: string;
  kind: "image" | "file";
  size: number;
};

export const communityAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  url: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .refine((url) => url.startsWith("/api/objects/"), "Attachments must be uploaded to object storage"),
  kind: z.enum(["image", "file"]),
  size: z.number().int().min(0).max(COMMUNITY_MAX_ATTACHMENT_BYTES),
});

const attachmentsSchema = z
  .array(communityAttachmentSchema)
  .max(COMMUNITY_MAX_ATTACHMENTS)
  .default([]);

/**
 * A post in the public community feed, written by a signed-in member rather
 * than the owner. `title` is required because the column is NOT NULL and the
 * composer always synthesises one from the first line of the body (or from the
 * presence of attachments). `anonymous` is only honoured when the community has
 * anonymous posting enabled, the route rejects it otherwise.
 */
export const createCommunityPostSchema = z.object({
  title: z.string().trim().min(1).max(COMMUNITY_MAX_POST_TITLE),
  body: z.string().trim().max(COMMUNITY_MAX_POST_BODY).default(""),
  tag: z.string().trim().max(40).default("Feedback"),
  anonymous: z.boolean().default(false),
  attachments: attachmentsSchema,
  /** ISO timestamp to hold the post back until; null/omitted publishes now. */
  scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const saveCommunityDraftSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase letters, numbers and dashes"),
  config: z.record(z.unknown()),
});

export type CommunityDraftPayload = z.infer<typeof saveCommunityDraftSchema>;
