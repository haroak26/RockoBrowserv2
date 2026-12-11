import { and, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { normalizeCommunityConfig } from "@shared/community";
import { db } from "../../db";
import {
  communities,
  communityAiUsage,
  communityFeedbackItems,
  communityPosts,
  PLAN_LIMITS,
  subscriptions,
  type CommunityFeedbackKind,
  type CommunityPost,
  type PlanTier,
} from "@shared/schema";
import {
  classifyPostForFeedback,
  isFeedbackAiConfigured,
  writeFeedbackItems,
  type WrittenFeedbackItem,
} from "./ai";

/**
 * Arc Triage pipeline. Every new community feed post is classified by
 * LFM3-1.7B; posts worth triaging become feedback items (rewritten into short
 * descriptions by the same model). A post that is both a bug and a feature
 * request becomes two items, each linked back to the source post.
 *
 * The pipeline never blocks publishing: without credentials, on timeouts, or
 * past a cap the post simply stays untagged for manual triage.
 */

/** Burst guard, so a flood cannot hammer the models in a single minute. */
const AI_BURST_PER_MINUTE = 20;

const burstWindows = new Map<string, number[]>();

function burstAllowed(communityId: string): boolean {
  const now = Date.now();
  const window = (burstWindows.get(communityId) ?? []).filter((at) => at > now - 60_000);
  if (window.length >= AI_BURST_PER_MINUTE) {
    burstWindows.set(communityId, window);
    return false;
  }
  window.push(now);
  burstWindows.set(communityId, window);
  return true;
}

/** The plan that governs the community's project. */
async function planForCommunity(communityId: string): Promise<PlanTier> {
  const [row] = await db
    .select({ plan: subscriptions.plan })
    .from(communities)
    .innerJoin(subscriptions, eq(subscriptions.projectId, communities.projectId))
    .where(eq(communities.id, communityId))
    .limit(1);
  return (row?.plan as PlanTier | undefined) ?? "free";
}

/** Consumes one unit of the daily budget and reports whether it was allowed. */
async function consumeBudget(communityId: string, plan: PlanTier): Promise<boolean> {
  const cap = PLAN_LIMITS[plan]?.autoTriageRequests ?? PLAN_LIMITS.free.autoTriageRequests;
  const [row] = await db
    .insert(communityAiUsage)
    .values({ communityId, day: sql`current_date`, count: 1 })
    .onConflictDoUpdate({
      target: [communityAiUsage.communityId, communityAiUsage.day],
      set: { count: sql`${communityAiUsage.count} + 1` },
    })
    .returning({ count: communityAiUsage.count });
  return Number(row?.count ?? 0) <= cap;
}

/** Bug and feature request imply feedback internally; plain posts use "feedback". */
function resolveKinds(classification: {
  feedback: boolean;
  bug: boolean;
  featureRequest: boolean;
}): CommunityFeedbackKind[] {
  const kinds: CommunityFeedbackKind[] = [];
  if (classification.bug) kinds.push("bug");
  if (classification.featureRequest) kinds.push("feature_request");
  if (kinds.length === 0 && classification.feedback) kinds.push("feedback");
  return kinds;
}

type ClassifiedPost = Pick<
  CommunityPost,
  "id" | "communityId" | "title" | "body" | "authorName" | "votes" | "tag"
>;

const BUG_PATTERN =
  /\b(bug|bugs|broken|break(?:s|ing)?|crash(?:es|ed|ing)?|error(?:s)?|fail(?:s|ed|ing|ure)?|not working|doesn'?t work|can'?t|cannot|unable to|glitch|regression|exception|issue(?:s)?|problem(?:s)?)\b/i;
const FEATURE_PATTERN =
  /\b(feature(?:s)?|feature request|suggest(?:ion|ions)?|idea(?:s)?|would be (?:nice|great|awesome|helpful)|please add|add support|support for|allow (?:me|us)|wish(?:list)?|improve(?:ment|ments)?)\b/i;

function tagWords(tag: string | null | undefined): string {
  return String(tag ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Deterministic triage used by the auto pipeline and as a fallback when the
 * model is unavailable. A post explicitly tagged Bug must never land on the
 * feedback board as generic feedback, even if its title never repeats the
 * word.
 */
export function inferFeedbackKinds(input: {
  tag?: string | null;
  title: string;
  body?: string | null;
}): CommunityFeedbackKind[] {
  const tag = tagWords(input.tag);
  const text = `${input.title} ${input.body ?? ""}`.trim();
  const kinds = new Set<CommunityFeedbackKind>();

  if (/\b(bug|issue|defect|error|broken|crash|regression)\b/.test(tag) || BUG_PATTERN.test(text)) {
    kinds.add("bug");
  }
  if (/\b(feature|request|idea|improvement|enhancement)\b/.test(tag) || FEATURE_PATTERN.test(text)) {
    kinds.add("feature_request");
  }
  // Only explicitly feedback-shaped posts become generic feedback; a
  // question or off-topic post should stay out of the board.
  if (kinds.size === 0 && /\b(feedback|general|other)\b/.test(tag)) {
    kinds.add("feedback");
  }
  return [...kinds];
}

const GENERIC_TAG_RE = /^(feedback|general|other)$/;

/**
 * Picks the owner's matching tag when a post filed under a generic tag is
 * clearly a bug or a feature request. Returns null when the tag should stay.
 */
export function autoTagForKinds(
  tags: string[],
  kinds: CommunityFeedbackKind[],
  currentTag?: string | null,
): string | null {
  if (currentTag && !GENERIC_TAG_RE.test(tagWords(currentTag))) return null;
  if (kinds.includes("bug")) {
    return tags.find((tag) => /\b(bug|issue|defect|error|broken|crash)\b/i.test(tag)) ?? null;
  }
  if (kinds.includes("feature_request")) {
    return (
      tags.find((tag) => /\b(feature|request|idea|improvement|enhancement)\b/i.test(tag)) ?? null
    );
  }
  return null;
}

/**
 * Backfills posts that have no feedback item yet, using the same deterministic
 * tag/keyword triage as new posts. Uses no model calls, so it is safe to run
 * whenever the owner opens the feedback board.
 */
export async function backfillFeedbackItems(communityId: string): Promise<void> {
  try {
    const posts = await db
      .select({
        id: communityPosts.id,
        title: communityPosts.title,
        body: communityPosts.body,
        tag: communityPosts.tag,
        authorName: communityPosts.authorName,
        votes: communityPosts.votes,
      })
      .from(communityPosts)
      .where(
        and(
          eq(communityPosts.communityId, communityId),
          or(
            isNull(communityPosts.scheduledAt),
            lte(communityPosts.scheduledAt, new Date()),
          ),
        ),
      )
      .orderBy(desc(communityPosts.createdAt))
      .limit(300);

    if (posts.length === 0) return;

    const existing = await db
      .select({
        sourcePostId: communityFeedbackItems.sourcePostId,
        kind: communityFeedbackItems.kind,
      })
      .from(communityFeedbackItems)
      .where(eq(communityFeedbackItems.communityId, communityId));

    const known = new Map<string, Set<string>>();
    for (const row of existing) {
      if (!row.sourcePostId) continue;
      const set = known.get(row.sourcePostId) ?? new Set<string>();
      set.add(row.kind);
      known.set(row.sourcePostId, set);
    }

    const [communityRow] = await db
      .select({ config: communities.config, name: communities.name })
      .from(communities)
      .where(eq(communities.id, communityId))
      .limit(1);
    const tags = normalizeCommunityConfig(communityRow?.config, communityRow?.name).tags;

    // Only posts with no triage item at all are backfilled. A post the owner
    // already edited or deleted items from must not be resurrected.
    const untriaged = posts.filter((post) => !known.has(post.id));
    const values = untriaged.flatMap((post) =>
      inferFeedbackKinds(post).map((kind) => ({
        communityId,
        sourcePostId: post.id,
        kind,
        title: post.title.trim().slice(0, 140) || "Feedback",
        body: post.body.trim().slice(0, 1200),
        authorName: post.authorName,
        status: "pending",
        votes: post.votes,
        origin: "auto",
      })),
    );

    if (values.length > 0) {
      await db.insert(communityFeedbackItems).values(values).onConflictDoNothing();
    }

    // Generic "Feedback" tags become the owner's Bug/Feature tag when the
    // copy is unambiguous, so the feed chip matches the triage.
    await Promise.all(
      untriaged.map(async (post) => {
        const nextTag = autoTagForKinds(tags, inferFeedbackKinds(post), post.tag);
        if (!nextTag || nextTag.toLowerCase() === post.tag.toLowerCase()) return;
        await db
          .update(communityPosts)
          .set({ tag: nextTag, updatedAt: new Date() })
          .where(eq(communityPosts.id, post.id));
      }),
    );
  } catch (err) {
    console.error("[community] feedback backfill failed:", err);
  }
}

/**
 * Classifies a just-published post and writes its feedback item(s). Intended to
 * run fire-and-forget after the response is sent.
 */
export async function autoClassifyPost(post: ClassifiedPost): Promise<void> {
  const text = `${post.title} ${post.body}`.trim();
  if (!text) return;

  try {
    // Tag/keyword triage always runs; the model only refines it. This keeps a
    // clearly tagged Bug working when Liquid AI is unconfigured or down.
    const inferred = inferFeedbackKinds(post);
    let aiKinds: CommunityFeedbackKind[] = [];
    let written: WrittenFeedbackItem[] | null = null;

    if (
      isFeedbackAiConfigured() &&
      burstAllowed(post.communityId) &&
      (await consumeBudget(post.communityId, await planForCommunity(post.communityId)))
    ) {
      const classification = await classifyPostForFeedback({
        title: post.title,
        body: post.body,
      });
      if (classification) {
        aiKinds = resolveKinds(classification);
        written = await writeFeedbackItems({
          title: post.title,
          body: post.body,
          bug: classification.bug || inferred.includes("bug"),
          featureRequest:
            classification.featureRequest || inferred.includes("feature_request"),
        });
      }
    }

    let kinds = [...new Set([...inferred, ...aiKinds])];
    // "bug" and "feature_request" already imply feedback internally; never
    // create a redundant generic item alongside them.
    if (kinds.some((kind) => kind !== "feedback")) {
      kinds = kinds.filter((kind) => kind !== "feedback");
    }
    if (kinds.length === 0) return;

    const fallback = (kind: CommunityFeedbackKind): WrittenFeedbackItem => ({
      kind,
      title: post.title.trim().slice(0, 140) || "Feedback",
      body: post.body.trim().slice(0, 1200),
    });
    const byKind = new Map((written ?? []).map((item) => [item.kind, item]));
    const items = kinds.map((kind) => byKind.get(kind) ?? fallback(kind));

    await db
      .insert(communityFeedbackItems)
      .values(
        items.map((item) => ({
          communityId: post.communityId,
          sourcePostId: post.id,
          kind: item.kind,
          title: item.title,
          body: item.body,
          authorName: post.authorName,
          status: "pending",
          // Seed with the post's live count so the author's automatic upvote
          // shows immediately; the board reads the source post's count anyway.
          votes: post.votes,
          origin: "auto",
        })),
      )
      .onConflictDoNothing();
  } catch (err) {
    console.error("[community] auto feedback failed:", err);
  }
}
