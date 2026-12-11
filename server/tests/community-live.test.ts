import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Communities have no draft state. A row written by an older build with
 * status = "draft" must still resolve publicly — and the shared serializer
 * must report it as published so the editor never shows a phantom draft.
 */
test("legacy draft community rows stay live", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [
    { db },
    { eq },
    {
      communities,
      communityChangelogEntries,
      communityFeedbackItems,
      communityPosts,
      projects,
    },
    { storage },
    { ensureCommunitySchema },
    { normalizeCommunityConfig },
    { getPublicCommunityPayload },
    { backfillFeedbackItems },
  ] = await Promise.all([
    import("../db"),
    import("drizzle-orm"),
    import("@shared/schema"),
    import("../storage"),
    import("../lib/community/schema"),
    import("@shared/community"),
    import("../routes/communities"),
    import("../lib/community/auto-feedback"),
  ]);

  // Resolve the runtime guard first, then write the legacy row directly so it
  // is not healed before the read under test.
  await ensureCommunitySchema();

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const slug = `legacy-community-${suffix}`;
  let projectId: string | undefined;

  try {
    const project = await storage.createProject(randomUUID(), {
      name: `Legacy Community ${suffix}`,
      slug: `legacy-community-${suffix}`,
    });
    projectId = project.id;
    // A public board is readable anonymously only after the workspace is Live.
    await db.update(projects).set({ stage: "live" }).where(eq(projects.id, project.id));

    const [community] = await db
      .insert(communities)
      .values({
        projectId: project.id,
        name: `Legacy Community ${suffix}`,
        slug,
        status: "draft",
        config: normalizeCommunityConfig(
          { visibility: "public", membersCanPost: true },
          `Legacy Community ${suffix}`,
        ),
        launchedAt: new Date(),
        publishedAt: null,
      })
      .returning();

    await db.insert(communityChangelogEntries).values([
      {
        communityId: community.id,
        date: "2026-10-20",
        scheduledAt: new Date(Date.now() - 60_000),
        tag: "New",
        title: "Scheduled in the past",
        body: "",
        points: [],
        published: true,
      },
      {
        communityId: community.id,
        date: "2026-10-21",
        scheduledAt: new Date(Date.now() + 60 * 60_000),
        tag: "New",
        title: "Scheduled in the future",
        body: "",
        points: [],
        published: true,
      },
    ]);

    const payload = (await getPublicCommunityPayload(project.slug, slug)) as {
      community?: { status?: string; publishedAt?: string | null };
      changelog?: { title: string }[];
    } | null;

    assert.ok(payload, "a legacy draft community should resolve publicly");
    assert.equal(payload?.community?.status, "published");
    assert.ok(payload?.community?.publishedAt, "a live community must have a publish date");
    assert.ok(
      payload?.changelog?.some((entry) => entry.title === "Scheduled in the past"),
      "a due scheduled entry should be public",
    );
    assert.ok(
      !payload?.changelog?.some((entry) => entry.title === "Scheduled in the future"),
      "a future scheduled entry should stay hidden",
    );

    // A clearly broken feature tagged as generic Feedback must be triaged as
    // a bug, including posts written before the classifier existed.
    const [post] = await db
      .insert(communityPosts)
      .values({
        communityId: community.id,
        authorName: "Test member",
        title: "Authentication with Google is not working",
        body: "The sign-in button closes the page.",
        tag: "Feedback",
      })
      .returning();
    await backfillFeedbackItems(community.id);
    const [item] = await db
      .select()
      .from(communityFeedbackItems)
      .where(eq(communityFeedbackItems.sourcePostId, post.id));
    assert.equal(item?.kind, "bug");

    const [retagged] = await db
      .select({ tag: communityPosts.tag })
      .from(communityPosts)
      .where(eq(communityPosts.id, post.id));
    assert.equal(retagged?.tag, "Bug");
  } finally {
    if (projectId) {
      await db.delete(projects).where(eq(projects.id, projectId));
    }
  }
});
