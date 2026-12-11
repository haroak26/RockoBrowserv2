import { Resend } from "resend";
import { DEFAULT_SYSTEM_MAIL_ADDRESS } from "@shared/email-addresses";

/**
 * Last-resort sender. Every call site passes an explicit `from` (the system
 * address for Rocko mail, the workspace slug address for project mail), so this
 * only matters if one is missing — and then it should still be the system
 * subdomain, never the apex.
 */
const SENDER_EMAIL = process.env.RESEND_FROM_EMAIL || DEFAULT_SYSTEM_MAIL_ADDRESS;
const SENDER_NAME = process.env.RESEND_FROM_NAME || "Rocko";
const MAX_RETRIES = 3;

/** A hung provider must not pin a request (or a background job) forever. */
const SEND_TIMEOUT_MS = 8_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

let client: Resend | null = null;

function getClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;
  if (!client) {
    client = new Resend(apiKey);
  }
  return client;
}

interface SendEmailParams {
  to: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  textContent: string;
  from?: { email: string; name?: string };
  replyTo?: string;
  /** Extra headers, e.g. List-Unsubscribe for bulk/list mail. */
  headers?: Record<string, string>;
  /** Attachments; `contentId` makes an image render inline via `cid:` in the HTML. */
  attachments?: { filename: string; content: string; contentType?: string; contentId?: string }[];
}

function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendViaResend(params: SendEmailParams): Promise<boolean> {
  const c = getClient();
  if (!c) return false;

  if (!validateEmail(params.to)) {
    console.warn("[resend] Invalid recipient email:", params.to);
    return false;
  }
  if (!params.subject) {
    console.warn("[resend] Empty subject, skipping");
    return false;
  }

  const fromEmail = params.from?.email || SENDER_EMAIL;
  const fromName = params.from?.name || SENDER_NAME;
  const from = fromName ? `${fromName} <${fromEmail}>` : fromEmail;
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const backoff = Math.min(1000 * 2 ** attempt, 10_000);
      console.warn(`[resend] Retry ${attempt + 1}/${MAX_RETRIES} after ${backoff}ms`);
      await sleep(backoff);
    }

    try {
      const { error } = await withTimeout(
        c.emails.send({
          from,
          to: [params.to],
          subject: params.subject,
          html: params.htmlContent,
          text: params.textContent,
          ...(params.replyTo ? { replyTo: params.replyTo } : {}),
          ...(params.headers ? { headers: params.headers } : {}),
          ...(params.attachments?.length
            ? {
                attachments: params.attachments.map((attachment) => ({
                  filename: attachment.filename,
                  content: attachment.content,
                  ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
                  ...(attachment.contentId ? { contentId: attachment.contentId } : {}),
                })),
              }
            : {}),
        }),
        SEND_TIMEOUT_MS,
        "[resend] send",
      );
      if (error) {
        lastError = error;
        console.warn(`[resend] Attempt ${attempt + 1}/${MAX_RETRIES} failed (from: ${from}, to: ${params.to}):`, error.message);
        continue;
      }
      return true;
    } catch (err) {
      lastError = err;
      console.warn(`[resend] Attempt ${attempt + 1}/${MAX_RETRIES} failed (from: ${from}, to: ${params.to}):`, err);
    }
  }

  console.warn("[resend] All retries exhausted, giving up:", lastError);
  return false;
}

/* ──────────────────────────────────────────────────────────────────────────
   PRODUCT UPDATES SEGMENT

   The "Product updates" preference in account settings mirrors a Resend
   segment, so marketing broadcasts can target exactly the people who opted
   in. Signups default to on and are joined immediately; toggling the setting
   off removes the contact from the segment (the contact itself is kept, so
   other segments and transactional mail are unaffected).

   Configure with RESEND_PRODUCT_UPDATES_SEGMENT_ID (the segment id from the
   Resend dashboard). Without it, every helper is a no-op.
   ────────────────────────────────────────────────────────────────────────── */

function productUpdatesSegmentId(): string | null {
  return process.env.RESEND_PRODUCT_UPDATES_SEGMENT_ID || null;
}

type NewsletterFrequency = "daily" | "weekly";

function stackNewsletterSegmentId(frequency?: NewsletterFrequency): string | null {
  if (frequency === "daily") return process.env.RESEND_WB_DAILY_SEGMENT_ID || null;
  if (frequency === "weekly") return process.env.RESEND_WB_WEEKLY_SEGMENT_ID || null;
  return null;
}

function isSegmentConfigured(segmentId: string | null): boolean {
  return Boolean(process.env.RESEND_API_KEY && segmentId);
}

/** Whether product-update audience sync is configured (key + segment id). */
export function isProductUpdatesAudienceConfigured(): boolean {
  return isSegmentConfigured(productUpdatesSegmentId());
}

/** Whether WaitBase newsletter signups have a Resend segment to land in. */
export function isStackNewsletterAudienceConfigured(frequency?: NewsletterFrequency): boolean {
  return isSegmentConfigured(stackNewsletterSegmentId(frequency));
}

async function addToSegment(
  email: string,
  segmentId: string | null,
  profile: { firstName?: string | null; lastName?: string | null },
  label: string,
): Promise<boolean> {
  const c = getClient();
  if (!c || !segmentId) return false;
  if (!validateEmail(email)) {
    console.warn("[resend] Invalid audience email:", email);
    return false;
  }

  try {
    // Upsert path first: a fresh contact can be created straight into the
    // segment. Existing contacts return an error and are linked below.
    const { error } = await withTimeout(
      c.contacts.create({
        email,
        ...(profile.firstName ? { firstName: profile.firstName } : {}),
        ...(profile.lastName ? { lastName: profile.lastName } : {}),
        segments: [{ id: segmentId }],
      }),
      SEND_TIMEOUT_MS,
      "[resend] contacts.create",
    );
    if (!error) return true;

    const { error: addError } = await withTimeout(
      c.contacts.segments.add({ email, segmentId }),
      SEND_TIMEOUT_MS,
      "[resend] contacts.segments.add",
    );
    if (!addError) return true;

    const message = `${error.message} ${addError.message}`.toLowerCase();
    if (message.includes("already") || message.includes("exists")) return true;

    console.warn(
      `[resend] Could not add ${email} to the ${label} segment:`,
      error.message,
      addError.message,
    );
    return false;
  } catch (err) {
    console.warn(`[resend] Could not add ${email} to the ${label} segment:`, err);
    return false;
  }
}

/**
 * Adds an email to the product-updates segment, creating the Resend contact
 * when needed. Never throws: audience sync must not fail a signup or a
 * preference save. Returns false when unconfigured or the API call fails.
 */
export async function addToProductUpdatesAudience(
  email: string,
  profile: { firstName?: string | null; lastName?: string | null } = {},
): Promise<boolean> {
  return addToSegment(email, productUpdatesSegmentId(), profile, "product updates");
}

/** Adds an email to the WaitBase newsletter segment. Never throws. */
export async function addToStackNewsletterAudience(
  email: string,
  profile: {
    firstName?: string | null;
    lastName?: string | null;
    frequency?: NewsletterFrequency;
  } = {},
): Promise<boolean> {
  return addToSegment(
    email,
    stackNewsletterSegmentId(profile.frequency),
    profile,
    "WaitBase newsletter",
  );
}

/**
 * Deletes a Resend contact entirely. Used after account deletion so the mail
 * processor no longer holds the person's name or email. Never throws.
 */
export async function deleteResendContact(email: string): Promise<boolean> {
  const c = getClient();
  if (!c) return false;
  if (!validateEmail(email)) return false;
  try {
    const { error } = await withTimeout(
      c.contacts.remove({ email }),
      SEND_TIMEOUT_MS,
      "[resend] contacts.remove",
    );
    if (error) {
      const message = error.message.toLowerCase();
      if (message.includes("not found") || message.includes("does not exist")) return true;
      console.warn("[resend] Could not delete contact:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[resend] Could not delete contact:", err);
    return false;
  }
}

/**
 * Best-effort lookup for newsletter subscriptions that only exist in Resend
 * (created before local subscriber rows shipped). Only the explicit daily and
 * weekly segment ids are checked, so the generic/product-updates fallback is
 * never mistaken for a newsletter subscription.
 */
export async function findStackNewsletterFrequency(
  email: string,
): Promise<NewsletterFrequency | null> {
  const c = getClient();
  if (!c || !validateEmail(email)) return null;
  const daily = process.env.RESEND_WB_DAILY_SEGMENT_ID;
  const weekly = process.env.RESEND_WB_WEEKLY_SEGMENT_ID;
  if (!daily && !weekly) return null;

  try {
    const { data, error } = await withTimeout(
      c.contacts.segments.list({ email }),
      SEND_TIMEOUT_MS,
      "[resend] contacts.segments.list",
    );
    if (error || !data) return null;
    const ids = new Set(data.data.map((segment) => segment.id));
    if (daily && ids.has(daily)) return "daily";
    if (weekly && ids.has(weekly)) return "weekly";
    return null;
  } catch {
    return null;
  }
}

/**
 * Removes an email from the WaitBase newsletter segment(s). With a frequency it
 * removes only that edition; without one it clears both daily and weekly.
 * Never throws.
 */
export async function removeFromStackNewsletterAudience(
  email: string,
  frequency?: NewsletterFrequency,
): Promise<boolean> {
  const c = getClient();
  if (!c) return false;
  if (!validateEmail(email)) {
    console.warn("[resend] Invalid audience email:", email);
    return false;
  }

  const segmentIds = new Set<string>();
  for (const edition of frequency ? [frequency] : (["daily", "weekly"] as const)) {
    const id = stackNewsletterSegmentId(edition);
    if (id) segmentIds.add(id);
  }
  if (segmentIds.size === 0) return false;

  let removed = false;
  for (const segmentId of segmentIds) {
    try {
      const { error } = await withTimeout(
        c.contacts.segments.remove({ email, segmentId }),
        SEND_TIMEOUT_MS,
        "[resend] contacts.segments.remove",
      );
      if (!error) removed = true;
    } catch (err) {
      console.warn("[resend] Could not remove newsletter segment link:", err);
    }
  }
  return removed;
}

/**
 * Removes an email from the product-updates segment. The Resend contact stays
 * in place. Never throws; a missing contact/segment link already reflects the
 * desired state.
 */
export async function removeFromProductUpdatesAudience(email: string): Promise<boolean> {
  const c = getClient();
  const segmentId = productUpdatesSegmentId();
  if (!c || !segmentId) return false;
  if (!validateEmail(email)) {
    console.warn("[resend] Invalid audience email:", email);
    return false;
  }

  try {
    const { error } = await withTimeout(
      c.contacts.segments.remove({ email, segmentId }),
      SEND_TIMEOUT_MS,
      "[resend] contacts.segments.remove",
    );
    if (!error) return true;
    return false;
  } catch (err) {
    console.warn(`[resend] Could not remove ${email} from the product updates segment:`, err);
    return false;
  }
}