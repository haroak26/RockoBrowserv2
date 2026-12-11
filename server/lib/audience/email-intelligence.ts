import { and, eq } from "drizzle-orm";
import {
  verifyEmail,
  type EmailVerificationReport,
} from "@visulima/email-verifier";
import enrichEmail from "enrich-email";
import {
  DEFAULT_AUDIENCE_SETTINGS,
  type AudienceSettings,
  type EmailEnrichment,
} from "@shared/audience";
import { waitlistSubscribers, waitlists } from "@shared/schema";
import { db } from "../../db";
import { healthFromReport } from "./health";

/** A silent check never runs longer than this, even if a mail server tarpits. */
const VERIFY_TIMEOUT_MS = 15_000;
const ENRICH_TIMEOUT_MS = 8_000;

const SMTP_OPTIONS = {
  timeout: 6_000,
  retries: 0,
  catchAllProbes: 0,
  fromEmail: "verify@askrocko.site",
  heloHost: "askrocko.site",
};

/** Subscribers currently being analysed, so a recheck cannot double-charge. */
const inFlight = new Set<string>();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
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

async function verifyAddress(
  email: string,
  settings: AudienceSettings,
): Promise<EmailVerificationReport | null> {
  try {
    return await withTimeout(
      verifyEmail(email, {
        offline: !settings.checkDeliverability,
        checkSmtp: settings.checkDeliverability,
        smtp: SMTP_OPTIONS,
      }),
      VERIFY_TIMEOUT_MS,
    );
  } catch (error) {
    console.warn("[audience] email verification failed:", email, error);
    return null;
  }
}

function isoUrl(value: URL | string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(String(value)).toString();
  } catch {
    return null;
  }
}

async function enrichAddress(
  email: string,
  report: EmailVerificationReport | null,
  settings: AudienceSettings,
): Promise<EmailEnrichment | null> {
  const base: EmailEnrichment = {
    provider: report?.provider?.display ?? null,
    free: report?.free ?? false,
    roleAccount: report?.role ?? false,
    role: report?.role ? "Role account" : null,
    displayName: report?.name?.fullName ?? null,
    checkedAt: new Date().toISOString(),
  };

  if (!settings.enrichProfiles) return base;

  try {
    const profile = await withTimeout(enrichEmail(email), ENRICH_TIMEOUT_MS);
    const guess = profile.guess ?? {};
    return {
      ...base,
      displayName: guess.displayName ?? guess.name ?? base.displayName ?? null,
      company: guess.company ?? null,
      location: guess.location ?? null,
      avatarUrl: isoUrl(guess.avatarUrl),
      website: isoUrl(guess.website),
      githubUrl: isoUrl(guess.githubUrl),
      twitterUrl: isoUrl(guess.twitterUrl),
    };
  } catch (error) {
    console.warn("[audience] profile enrichment failed:", email, error);
    return base;
  }
}

/**
 * Runs the invisible deliverability + enrichment pass for one subscriber.
 *
 * Called after the member has verified their 6-digit code. It never sends an
 * email; it only probes the address and stores the result for signup health checks.
 */
export async function analyzeSubscriber(subscriberId: string): Promise<void> {
  if (inFlight.has(subscriberId)) return;
  inFlight.add(subscriberId);

  try {
    const [row] = await db
      .select({
        id: waitlistSubscribers.id,
        email: waitlistSubscribers.email,
      })
      .from(waitlistSubscribers)
      .where(eq(waitlistSubscribers.id, subscriberId))
      .limit(1);

    if (!row) return;

    // Deliverability, disposable-domain blocking and risky-mailbox flagging
    // are part of the signup contract, not workspace preferences.
    const settings = DEFAULT_AUDIENCE_SETTINGS;
    const report = await verifyAddress(row.email, settings);
    const health = report
      ? healthFromReport(report, settings)
      : "unknown";
    const enrichment = await enrichAddress(row.email, report, settings);

    const patch: Partial<typeof waitlistSubscribers.$inferInsert> = {
      emailHealth: health,
      emailHealthReason: report?.reason ?? "verification_failed",
      emailHealthScore: typeof report?.score === "number" ? report.score : null,
      emailHealthCheckedAt: new Date(),
      emailEnrichment: enrichment,
      emailEnrichedAt: enrichment ? new Date() : null,
    };

    if (
      settings.overwriteEnrichment &&
      enrichment?.displayName &&
      enrichment.displayName.trim()
    ) {
      patch.name = enrichment.displayName.trim().slice(0, 200);
    }

    await db
      .update(waitlistSubscribers)
      .set(patch)
      .where(eq(waitlistSubscribers.id, subscriberId));
  } catch (error) {
    console.error("[audience] subscriber analysis failed:", subscriberId, error);
  } finally {
    inFlight.delete(subscriberId);
  }
}

/**
 * Re-runs the silent checks for a workspace's verified members. Work happens in
 * the background at low concurrency so SMTP probes do not flood mail servers.
 */
export async function analyzeProjectAudience(
  projectId: string,
  limit = 150,
): Promise<number> {
  const rows = await db
    .select({ id: waitlistSubscribers.id })
    .from(waitlistSubscribers)
    .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
    .where(
      and(
        eq(waitlists.projectId, projectId),
        eq(waitlistSubscribers.status, "confirmed"),
      ),
    )
    .orderBy(waitlistSubscribers.createdAt)
    .limit(limit);

  const queue = rows.map((row) => row.id);
  let processed = 0;

  const workers = Array.from({ length: 3 }, async () => {
    while (queue.length > 0) {
      const id = queue.shift();
      if (!id) break;
      await analyzeSubscriber(id);
      processed += 1;
    }
  });

  await Promise.all(workers);
  return processed;
}
