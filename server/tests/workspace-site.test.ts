import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { communities, projects, waitlists } from "@shared/schema";
import { normalizeCommunityConfig } from "@shared/community";
import { normalizeWaitlistConfig } from "@shared/waitlist";
import { registerCustomDomainRoutes } from "../routes/custom-domains";

test("workspace site hosts resolve the community and waitlists", async () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const project = await storage.createProject(randomUUID(), {
    name: `Site ${suffix}`,
    slug: `site-${suffix}`,
  });

  const waitlistSlug = `wl-${suffix}`;
  await db.insert(waitlists).values({
    projectId: project.id,
    name: `Waitlist ${suffix}`,
    slug: waitlistSlug,
    template: "round",
    status: "published",
    config: normalizeWaitlistConfig({}, "round", `Waitlist ${suffix}`),
    publishedAt: new Date(),
  });

  const app = express();
  app.use(express.json());
  registerCustomDomainRoutes(app);
  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const waitlistSite = await fetch(
      `${base}/api/public/domain?host=${encodeURIComponent(`${project.slug}.askrocko.site`)}`,
    );
    assert.equal(waitlistSite.status, 200);
    const waitlistBody = (await waitlistSite.json()) as {
      domain: {
        type: string;
        workspaceSlug: string;
        site: { waitlists: { slug: string }[]; rootType: string; rootSlug: string };
      };
    };
    assert.equal(waitlistBody.domain.type, "site");
    assert.equal(waitlistBody.domain.workspaceSlug, project.slug);
    assert.equal(waitlistBody.domain.site.rootType, "waitlist");
    assert.equal(waitlistBody.domain.site.rootSlug, waitlistSlug);
    assert.ok(waitlistBody.domain.site.waitlists.some((row) => row.slug === waitlistSlug));

    await db.insert(communities).values({
      projectId: project.id,
      name: `Community ${suffix}`,
      slug: `cc-${suffix}`,
      status: "published",
      config: normalizeCommunityConfig(
        { approval: "on_join", visibility: "public", membersCanPost: true },
        `Community ${suffix}`,
      ),
      launchedAt: new Date(),
    });

    const communitySite = await fetch(
      `${base}/api/public/domain?host=${encodeURIComponent(`${project.slug}.askrocko.site`)}`,
    );
    assert.equal(communitySite.status, 200);
    const communityBody = (await communitySite.json()) as {
      domain: { site: { rootType: string; community: { slug: string } | null } };
    };
    assert.equal(communityBody.domain.site.rootType, "community");
    assert.equal(communityBody.domain.site.community?.slug, `cc-${suffix}`);

    // A private launched community still owns the workspace root. Its payload
    // is omitted so the client opens the board and redirects to member auth.
    await db
      .update(communities)
      .set({
        config: normalizeCommunityConfig(
          { approval: "manual", visibility: "private", membersCanPost: false },
          `Community ${suffix}`,
        ),
      })
      .where(eq(communities.projectId, project.id));
    const privateSite = await fetch(
      `${base}/api/public/domain?host=${encodeURIComponent(`${project.slug}.askrocko.site`)}`,
    );
    const privateBody = (await privateSite.json()) as {
      domain: { payload: unknown; site: { rootType: string; rootSlug: string } };
    };
    assert.equal(privateBody.domain.site.rootType, "community");
    assert.equal(privateBody.domain.site.rootSlug, `cc-${suffix}`);
    assert.equal(privateBody.domain.payload, null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(communities).where(eq(communities.projectId, project.id)).catch(() => {});
    await db.delete(waitlists).where(eq(waitlists.projectId, project.id)).catch(() => {});
    await db.delete(projects).where(eq(projects.id, project.id)).catch(() => {});
  }
});
