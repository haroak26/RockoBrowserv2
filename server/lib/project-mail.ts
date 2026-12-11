import { eq } from "drizzle-orm";
import { db } from "../db";
import { projects, subscriptions, type PlanTier } from "@shared/schema";
import {
  DEFAULT_WAITLISTS_MAIL_DOMAIN,
  projectMailAddress,
  projectMailFromName,
  type ProjectMailKind,
} from "@shared/email-addresses";
import { normalizeProjectRewards, type ProjectRewards } from "@shared/rewards";
import { resolveProjectEmailMark, type EmailAttachment } from "../email-logo";

export type ProjectMailContext = {
  name: string;
  slug: string;
  logoUrl: string | null;
  hideBranding: boolean;
  rewards: ProjectRewards;
  /** Free workspaces send as Rocko instead of their own sender name. */
  plan: PlanTier;
};

export type MailFrom = { email: string; name: string };

/**
 * Everything the workspace senders need in one query: the workspace identity,
 * logo and rewards used to build its mail.
 */
export async function loadProjectMailContext(
  projectId: string | null | undefined,
): Promise<ProjectMailContext | null> {
  if (!projectId) return null;
  const [[row], [subscription]] = await Promise.all([
    db
      .select({
        name: projects.name,
        slug: projects.slug,
        logoUrl: projects.logoUrl,
        hideBranding: projects.hideBranding,
        rewards: projects.rewards,
      })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1),
    db
      .select({ plan: subscriptions.plan })
      .from(subscriptions)
      .where(eq(subscriptions.projectId, projectId))
      .limit(1),
  ]);
  if (!row) return null;
  return {
    ...row,
    rewards: normalizeProjectRewards(row.rewards),
    plan: (subscription?.plan as PlanTier) ?? "free",
  };
}

/**
 * The project's sending identity: `<project-slug>@askrocko.site` with
 * the sender name `<Project> Waitlist` or `<Project> Community`. Only null when
 * the workspace row is missing or its slug is unusable.
 *
 * `WAITLISTS_MAIL_DOMAIN` overrides the domain for a deployment on another
 * host; by default every waitlist and community sends as its own slug address,
 * which is what makes project mail attributable in an inbox.
 */
export function projectMailFrom(
  project: ProjectMailContext | null,
  kind: ProjectMailKind,
): MailFrom | null {
  if (!project) return null;
  const domain = (process.env.WAITLISTS_MAIL_DOMAIN || "").trim() || DEFAULT_WAITLISTS_MAIL_DOMAIN;
  const email = projectMailAddress(project.slug, domain);
  if (!email) return null;
  return {
    email,
    name: projectMailFromName(project.plan === "free" ? "" : project.name, kind),
  };
}

/**
 * The workspace logo in the two shapes a send needs: the `src` for the built-in
 * email layout, and the inline attachment that makes it render with remote
 * images blocked. Both are absent when the workspace has no raster logo. Pass the
 * request's public base so relative `/api/objects/...` uploads can be fetched.
 */
export async function projectEmailLogo(
  project: ProjectMailContext | null,
  baseUrl?: string | null,
): Promise<{
  logoUrl: string | null;
  attachments?: EmailAttachment[];
}> {
  const mark = await resolveProjectEmailMark(project?.logoUrl, baseUrl);
  if (!mark) return { logoUrl: null };
  return {
    logoUrl: mark.src,
    attachments: mark.attachment ? [mark.attachment] : undefined,
  };
}
