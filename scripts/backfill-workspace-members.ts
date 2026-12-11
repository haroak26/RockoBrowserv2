/**
 * Rocko 2.0 member + feedback backfill (Phase 0 rehearsal, reused in Phase 1).
 *
 * Safety:
 * - Reads `V2_BACKFILL_DATABASE_URL`, never the shell `DATABASE_URL`.
 * - Refuses Neon hosts unless `ALLOW_REMOTE_BACKFILL=1` is set.
 * - Dry-run by default: every write happens inside a transaction that is
 *   rolled back. Pass `--apply` to commit.
 *
 * Usage:
 *   V2_BACKFILL_DATABASE_URL=postgres://... npx tsx scripts/backfill-workspace-members.ts
 *   V2_BACKFILL_DATABASE_URL=postgres://... npx tsx scripts/backfill-workspace-members.ts --apply
 *
 * The target tables come from scripts/sql/waitimo-2.0-foundation.sql.
 * The design is reviewed in docs/waitimo-2.0-data-migration.md.
 */
import { Pool } from "pg";

const APPLY = process.argv.includes("--apply");
const FOUNDATION_SQL = "scripts/sql/waitimo-2.0-foundation.sql";

function fail(message: string): never {
  console.error(`[backfill] ${message}`);
  process.exit(1);
}

const connectionString = process.env.V2_BACKFILL_DATABASE_URL?.trim();
if (!connectionString) {
  fail(
    "V2_BACKFILL_DATABASE_URL is required. Use a disposable Postgres URL; the script never reads DATABASE_URL.",
  );
}

let hostname = "";
try {
  const parsed = new URL(connectionString);
  hostname = parsed.hostname.toLowerCase();
} catch {
  fail("V2_BACKFILL_DATABASE_URL is not a valid URL.");
}

if (hostname.includes("neon.tech") && process.env.ALLOW_REMOTE_BACKFILL !== "1") {
  fail(
    "Refusing a Neon host. Set ALLOW_REMOTE_BACKFILL=1 only after confirming the database is a disposable snapshot.",
  );
}

const pool = new Pool({ connectionString, max: 2 });

type Phase = {
  name: string;
  sql: string;
};

const phases: Phase[] = [
  {
    name: "workspace_members",
    sql: `
      WITH source AS (
        SELECT
          w.project_id AS workspace_id,
          lower(btrim(m.email)) AS email,
          NULLIF(btrim(m.name), '') AS name,
          NULL::text AS avatar_url,
          m.email_health,
          m.email_health_checked_at AS health_checked_at,
          'waitlist'::text AS source,
          1 AS name_priority,
          (m.confirmed_at IS NOT NULL) AS is_confirmed,
          m.created_at AS seen_at,
          COALESCE(m.confirmed_at, m.community_joined_at, m.created_at) AS last_seen_at,
          m.id::text AS legacy_member_id,
          NULL::text AS legacy_account_id
        FROM members m
        JOIN waitlists w ON w.id = m.waitlist_id
        WHERE m.email IS NOT NULL AND btrim(m.email) <> ''

        UNION ALL

        SELECT
          c.project_id,
          lower(btrim(a.email)),
          NULLIF(btrim(a.name), ''),
          NULLIF(a.avatar_url, ''),
          'unknown'::text,
          NULL::timestamptz,
          CASE WHEN a.direct_member THEN 'direct' ELSE 'waitlist' END,
          0,
          true,
          a.created_at,
          COALESCE(a.last_login_at, a.updated_at, a.created_at),
          NULL::text,
          a.id::text
        FROM member_accounts a
        JOIN communities c ON c.id = a.community_id
        WHERE a.email IS NOT NULL AND btrim(a.email) <> ''
      ),
      grouped AS (
        SELECT
          workspace_id,
          email,
          (array_agg(name ORDER BY name_priority ASC, is_confirmed DESC, seen_at DESC)
            FILTER (WHERE name IS NOT NULL))[1] AS name,
          (array_agg(avatar_url ORDER BY last_seen_at DESC NULLS LAST) FILTER (WHERE avatar_url IS NOT NULL))[1] AS avatar_url,
          bool_or(source = 'direct') AS is_direct,
          min(seen_at) AS first_seen_at,
          max(last_seen_at) AS last_seen_at,
          COALESCE(
            (array_agg(email_health ORDER BY health_checked_at DESC NULLS LAST)
              FILTER (WHERE email_health IS NOT NULL AND email_health <> 'unknown'))[1],
            'unknown'
          ) AS email_health,
          jsonb_build_object(
            'legacyMemberIds',
            COALESCE(
              array_agg(DISTINCT legacy_member_id) FILTER (WHERE legacy_member_id IS NOT NULL),
              '{}'::text[]
            ),
            'legacyAccountIds',
            COALESCE(
              array_agg(DISTINCT legacy_account_id) FILTER (WHERE legacy_account_id IS NOT NULL),
              '{}'::text[]
            )
          ) AS metadata
        FROM source
        GROUP BY workspace_id, email
      )
      INSERT INTO workspace_members (
        workspace_id, email, name, avatar_url, source, metadata,
        email_health, first_seen_at, last_seen_at
      )
      SELECT
        workspace_id,
        email,
        name,
        avatar_url,
        CASE WHEN is_direct THEN 'direct' ELSE 'waitlist' END,
        metadata,
        email_health,
        first_seen_at,
        last_seen_at
      FROM grouped
      ON CONFLICT (workspace_id, email) WHERE deleted_at IS NULL DO NOTHING
    `,
  },
  {
    name: "waitlist_entries",
    sql: `
      WITH ranked AS (
        SELECT
          m.*,
          lower(btrim(m.email)) AS normalized_email,
          row_number() OVER (
            PARTITION BY m.waitlist_id, lower(btrim(m.email))
            ORDER BY (m.confirmed_at IS NOT NULL) DESC, m.created_at ASC, m.id ASC
          ) AS rn
        FROM members m
        WHERE m.email IS NOT NULL AND btrim(m.email) <> ''
      ),
      winners AS (
        SELECT r.*, wm.id AS workspace_member_id
        FROM ranked r
        JOIN waitlists w ON w.id = r.waitlist_id
        JOIN workspace_members wm
          ON wm.workspace_id = w.project_id
         AND wm.email = r.normalized_email
         AND wm.deleted_at IS NULL
        WHERE r.rn = 1
      )
      INSERT INTO waitlist_entries (
        waitlist_id, workspace_member_id, status, position, referral_code,
        referred_by, source, fields, confirm_token, confirm_token_expires_at,
        unsubscribe_token, confirmed_at, unsubscribed_at, ip_address,
        legacy_member_id, created_at, updated_at
      )
      SELECT
        waitlist_id,
        workspace_member_id,
        CASE
          WHEN unsubscribed_at IS NOT NULL OR status = 'unsubscribed' THEN 'unsubscribed'
          WHEN status = 'confirmed' THEN 'confirmed'
          ELSE 'pending'
        END,
        position,
        referral_code,
        referred_by,
        source,
        fields,
        confirm_token,
        confirm_token_expires_at,
        unsubscribe_token,
        confirmed_at,
        unsubscribed_at,
        ip_address,
        id,
        created_at,
        created_at
      FROM winners
      ON CONFLICT (legacy_member_id) DO NOTHING
    `,
  },
  {
    name: "member_account_links",
    sql: `
      WITH ranked AS (
        SELECT
          a.id AS account_id,
          wm.id AS workspace_member_id,
          row_number() OVER (
            PARTITION BY wm.id
            ORDER BY a.last_login_at DESC NULLS LAST, a.updated_at DESC
          ) AS rn
        FROM member_accounts a
        JOIN communities c ON c.id = a.community_id
        JOIN workspace_members wm
          ON wm.workspace_id = c.project_id
         AND wm.email = lower(btrim(a.email))
         AND wm.deleted_at IS NULL
        WHERE a.workspace_member_id IS NULL
      )
      UPDATE member_accounts a
      SET workspace_member_id = ranked.workspace_member_id
      FROM ranked
      WHERE a.id = ranked.account_id
        AND ranked.rn = 1
    `,
  },
  {
    name: "feedback_topics",
    sql: `
      WITH tags AS (
        SELECT c.project_id AS workspace_id, btrim(p.tag) AS name
        FROM community_posts p
        JOIN communities c ON c.id = p.community_id
        WHERE p.tag IS NOT NULL AND btrim(p.tag) <> ''

        UNION

        SELECT c.project_id, btrim(r.tag)
        FROM community_roadmap_items r
        JOIN communities c ON c.id = r.community_id
        WHERE r.tag IS NOT NULL AND btrim(r.tag) <> ''
      ),
      cleaned AS (
        SELECT
          workspace_id,
          name,
          COALESCE(
            NULLIF(
              trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')),
              ''
            ),
            'general'
          ) AS slug
        FROM tags
      ),
      dedup AS (
        SELECT DISTINCT ON (workspace_id, slug) workspace_id, name, slug
        FROM cleaned
        ORDER BY workspace_id, slug, name
      )
      INSERT INTO feedback_topics (workspace_id, name, slug)
      SELECT workspace_id, name, slug FROM dedup
      ON CONFLICT (workspace_id, slug) DO NOTHING
    `,
  },
  {
    name: "feedback_from_posts",
    sql: `
      INSERT INTO feedback_items (
        workspace_id, author_member_id, author_user_id, author_name,
        anonymous, kind, title, body, status, visibility, topic_id,
        votes_count, comments_count, pinned, scheduled_at, attachments,
        source, legacy_post_id, created_at, updated_at
      )
      SELECT
        c.project_id,
        COALESCE(wm_account.id, wm_user.id),
        p.created_by,
        p.author_name,
        p.anonymous,
        CASE
          WHEN lower(coalesce(p.tag, '')) LIKE '%bug%' THEN 'bug'
          WHEN lower(coalesce(p.tag, '')) LIKE '%question%'
            OR lower(coalesce(p.tag, '')) LIKE '%help%' THEN 'question'
          ELSE 'idea'
        END,
        p.title,
        p.body,
        CASE p.status
          WHEN 'planned' THEN 'planned'
          WHEN 'in_progress' THEN 'in_progress'
          WHEN 'shipped' THEN 'shipped'
          WHEN 'closed' THEN 'closed'
          ELSE 'under_review'
        END,
        'public',
        t.id,
        (SELECT count(*)::int FROM community_post_likes l WHERE l.post_id = p.id),
        (SELECT count(*)::int FROM community_post_comments cm WHERE cm.post_id = p.id),
        p.pinned,
        p.scheduled_at,
        p.attachments,
        'stream',
        p.id,
        p.created_at,
        p.updated_at
      FROM community_posts p
      JOIN communities c ON c.id = p.community_id
      LEFT JOIN member_accounts a ON a.id = p.member_id
      LEFT JOIN workspace_members wm_account ON wm_account.id = a.workspace_member_id
      LEFT JOIN users u ON u.id = p.created_by
      LEFT JOIN workspace_members wm_user
        ON wm_user.workspace_id = c.project_id
       AND wm_user.email = lower(btrim(u.email))
       AND wm_user.deleted_at IS NULL
      LEFT JOIN feedback_topics t
        ON t.workspace_id = c.project_id
       AND t.slug = COALESCE(
         NULLIF(
           trim(both '-' from regexp_replace(lower(btrim(p.tag)), '[^a-z0-9]+', '-', 'g')),
           ''
         ),
         'general'
       )
      ON CONFLICT (legacy_post_id) DO NOTHING
    `,
  },
  {
    name: "merge_feedback_mirror",
    sql: `
      WITH mirror AS (
        SELECT DISTINCT ON (m.source_post_id)
          m.*
        FROM community_feedback_items m
        WHERE m.source_post_id IS NOT NULL
        ORDER BY m.source_post_id, m.updated_at DESC, m.created_at DESC
      )
      UPDATE feedback_items f
      SET
        kind = m.kind,
        status = CASE
          WHEN (
            CASE m.status
              WHEN 'pending' THEN 0
              WHEN 'in_review' THEN 1
              WHEN 'planned' THEN 2
              WHEN 'in_progress' THEN 3
              WHEN 'shipped' THEN 4
              ELSE 0
            END
          ) > (
            CASE f.status
              WHEN 'under_review' THEN 1
              WHEN 'planned' THEN 2
              WHEN 'in_progress' THEN 3
              WHEN 'shipped' THEN 4
              WHEN 'closed' THEN 5
              ELSE 0
            END
          )
          THEN CASE m.status
            WHEN 'planned' THEN 'planned'
            WHEN 'in_progress' THEN 'in_progress'
            WHEN 'shipped' THEN 'shipped'
            ELSE 'under_review'
          END
          ELSE f.status
        END,
        title = CASE WHEN btrim(f.title) = '' THEN m.title ELSE f.title END,
        body = CASE WHEN btrim(f.body) = '' THEN m.body ELSE f.body END,
        updated_at = GREATEST(f.updated_at, m.updated_at)
      FROM mirror m
      WHERE f.legacy_post_id = m.source_post_id
    `,
  },
  {
    name: "feedback_from_owner_mirror",
    sql: `
      INSERT INTO feedback_items (
        workspace_id, author_name, kind, title, body, status, visibility,
        source, legacy_feedback_item_id, created_at, updated_at
      )
      SELECT
        c.project_id,
        m.author_name,
        m.kind,
        m.title,
        m.body,
        CASE m.status
          WHEN 'planned' THEN 'planned'
          WHEN 'in_progress' THEN 'in_progress'
          WHEN 'shipped' THEN 'shipped'
          ELSE 'under_review'
        END,
        'internal',
        'owner',
        m.id,
        m.created_at,
        m.updated_at
      FROM community_feedback_items m
      JOIN communities c ON c.id = m.community_id
      WHERE m.source_post_id IS NULL
         OR NOT EXISTS (
           SELECT 1 FROM community_posts p WHERE p.id = m.source_post_id
         )
      ON CONFLICT (legacy_feedback_item_id) DO NOTHING
    `,
  },
  {
    name: "feedback_votes",
    sql: `
      INSERT INTO feedback_votes (
        feedback_id, workspace_member_id, user_id, created_at
      )
      SELECT
        f.id,
        COALESCE(wm_account.id, wm_user.id),
        CASE
          WHEN COALESCE(wm_account.id, wm_user.id) IS NOT NULL THEN NULL
          ELSE l.user_id
        END,
        l.created_at
      FROM community_post_likes l
      JOIN community_posts p ON p.id = l.post_id
      JOIN feedback_items f ON f.legacy_post_id = p.id
      LEFT JOIN member_accounts a ON a.id = l.member_id
      LEFT JOIN workspace_members wm_account ON wm_account.id = a.workspace_member_id
      LEFT JOIN users u ON u.id = l.user_id
      LEFT JOIN workspace_members wm_user
        ON wm_user.workspace_id = f.workspace_id
       AND wm_user.email = lower(btrim(u.email))
       AND wm_user.deleted_at IS NULL
      WHERE COALESCE(wm_account.id, wm_user.id) IS NOT NULL
         OR l.user_id IS NOT NULL
      ON CONFLICT DO NOTHING
    `,
  },
  {
    name: "feedback_comments",
    sql: `
      INSERT INTO feedback_comments (
        feedback_id, workspace_member_id, author_user_id, author_name,
        author_avatar_url, anonymous, body, attachments, legacy_comment_id,
        created_at
      )
      SELECT
        f.id,
        COALESCE(wm_account.id, wm_user.id),
        c.author_user_id,
        c.author_name,
        c.author_avatar_url,
        c.anonymous,
        c.body,
        c.attachments,
        c.id,
        c.created_at
      FROM community_post_comments c
      JOIN community_posts p ON p.id = c.post_id
      JOIN feedback_items f ON f.legacy_post_id = p.id
      LEFT JOIN member_accounts a ON a.id = c.member_id
      LEFT JOIN workspace_members wm_account ON wm_account.id = a.workspace_member_id
      LEFT JOIN users u ON u.id = c.author_user_id
      LEFT JOIN workspace_members wm_user
        ON wm_user.workspace_id = f.workspace_id
       AND wm_user.email = lower(btrim(u.email))
       AND wm_user.deleted_at IS NULL
      ON CONFLICT (legacy_comment_id) DO NOTHING
    `,
  },
  {
    name: "feedback_comment_parents",
    sql: `
      UPDATE feedback_comments child
      SET parent_id = parent.id
      FROM community_post_comments old_child
      JOIN community_post_comments old_parent ON old_parent.id = old_child.parent_id
      JOIN feedback_comments parent ON parent.legacy_comment_id = old_parent.id
      WHERE child.legacy_comment_id = old_child.id
    `,
  },
  {
    name: "releases",
    sql: `
      INSERT INTO releases (
        workspace_id, created_by_user_id, title, body, date, tags, points,
        published, published_at, scheduled_at, legacy_changelog_entry_id,
        created_at, updated_at
      )
      SELECT
        c.project_id,
        e.created_by,
        e.title,
        e.body,
        e.date,
        CASE
          WHEN btrim(e.tag) <> '' THEN jsonb_build_array(e.tag)
          ELSE '[]'::jsonb
        END,
        e.points,
        e.published,
        CASE WHEN e.published THEN COALESCE(e.scheduled_at, e.updated_at) ELSE NULL END,
        e.scheduled_at,
        e.id,
        e.created_at,
        e.updated_at
      FROM community_changelog_entries e
      JOIN communities c ON c.id = e.community_id
      ON CONFLICT (legacy_changelog_entry_id) DO NOTHING
    `,
  },
  {
    name: "feedback_from_roadmap",
    sql: `
      INSERT INTO feedback_items (
        workspace_id, author_user_id, author_name, kind, title, body,
        status, visibility, topic_id, source, legacy_roadmap_item_id,
        created_at, updated_at
      )
      SELECT
        c.project_id,
        p.owner_id,
        COALESCE(u.display_name, u.username, ''),
        'idea',
        r.title,
        r.body,
        CASE r.stage
          WHEN 'complete' THEN 'shipped'
          WHEN 'in_progress' THEN 'in_progress'
          ELSE 'planned'
        END,
        'public',
        t.id,
        'legacy_roadmap',
        r.id,
        r.created_at,
        r.updated_at
      FROM community_roadmap_items r
      JOIN communities c ON c.id = r.community_id
      JOIN projects p ON p.id = c.project_id
      LEFT JOIN users u ON u.id = p.owner_id
      LEFT JOIN feedback_topics t
        ON t.workspace_id = c.project_id
       AND t.slug = COALESCE(
         NULLIF(
           trim(both '-' from regexp_replace(lower(btrim(r.tag)), '[^a-z0-9]+', '-', 'g')),
           ''
         ),
         'general'
       )
      ON CONFLICT (legacy_roadmap_item_id) DO NOTHING
    `,
  },
  {
    name: "feedback_from_widget",
    sql: `
      INSERT INTO feedback_items (
        workspace_id, kind, title, body, status, visibility, source,
        legacy_widget_submission_id, created_at, updated_at
      )
      SELECT
        w.project_id,
        CASE
          WHEN lower(s.stack) LIKE '%bug%' THEN 'bug'
          ELSE 'idea'
        END,
        left(split_part(s.message, E'\\n', 1), 140),
        s.message,
        'under_review',
        'internal',
        'widget',
        s.id,
        s.created_at,
        s.created_at
      FROM widget_submissions s
      JOIN widgets w ON w.id = s.widget_id
      ON CONFLICT (legacy_widget_submission_id) DO NOTHING
    `,
  },
  {
    name: "reconcile_counters",
    sql: `
      UPDATE feedback_items f
      SET votes_count = (
        SELECT count(*)::int FROM feedback_votes v WHERE v.feedback_id = f.id
      );
      UPDATE feedback_items f
      SET comments_count = (
        SELECT count(*)::int
        FROM feedback_comments c
        WHERE c.feedback_id = f.id AND c.hidden_at IS NULL
      );
    `,
  },
];

async function main(): Promise<void> {
  const client = await pool.connect();
  try {
    const guard = await client.query(`
      SELECT
        to_regclass('public.members') AS legacy_members,
        to_regclass('public.workspace_members') AS workspace_members,
        to_regclass('public.feedback_items') AS feedback_items
    `);
    const row = guard.rows[0];
    if (!row?.legacy_members) {
      fail("Legacy tables are missing. Run this against a copy of the current schema.");
    }
    if (!row?.workspace_members || !row?.feedback_items) {
      fail(
        `New tables are missing. Apply ${FOUNDATION_SQL} to this disposable database first.`,
      );
    }

    await client.query("BEGIN");

    const results: Array<{ phase: string; affected: number }> = [];
    for (const phase of phases) {
      const result = await client.query(phase.sql);
      const affected =
        (result.rowCount ?? 0) +
        (Array.isArray(result) ? result.reduce((sum, r) => sum + (r.rowCount ?? 0), 0) : 0);
      results.push({ phase: phase.name, affected });
      console.log(
        `[backfill] ${phase.name}: ${affected} row${affected === 1 ? "" : "s"}`,
      );
    }

    const source = await client.query(`
      SELECT
        (SELECT count(*) FROM members)::int AS legacy_waitlist_rows,
        (SELECT count(*) FROM member_accounts)::int AS legacy_account_rows,
        (SELECT count(*) FROM community_posts)::int AS legacy_post_rows,
        (SELECT count(*) FROM community_post_likes)::int AS legacy_like_rows,
        (SELECT count(*) FROM community_post_comments)::int AS legacy_comment_rows,
        (SELECT count(*) FROM community_feedback_items)::int AS legacy_mirror_rows,
        (SELECT count(*) FROM community_roadmap_items)::int AS legacy_roadmap_rows,
        (SELECT count(*) FROM community_changelog_entries)::int AS legacy_release_rows,
        (SELECT count(*) FROM widget_submissions)::int AS legacy_widget_rows
    `);

    const target = await client.query(`
      SELECT
        (SELECT count(*) FROM workspace_members)::int AS members,
        (SELECT count(*) FROM waitlist_entries)::int AS waitlist_entries,
        (SELECT count(*) FROM member_accounts WHERE workspace_member_id IS NOT NULL)::int AS linked_accounts,
        (SELECT count(*) FROM feedback_topics)::int AS topics,
        (SELECT count(*) FROM feedback_items)::int AS feedback_items,
        (SELECT count(*) FROM feedback_items WHERE source = 'stream')::int AS from_posts,
        (SELECT count(*) FROM feedback_items WHERE source = 'owner')::int AS from_owner,
        (SELECT count(*) FROM feedback_items WHERE source = 'legacy_roadmap')::int AS from_roadmap,
        (SELECT count(*) FROM feedback_items WHERE source = 'widget')::int AS from_widget,
        (SELECT count(*) FROM feedback_votes)::int AS votes,
        (SELECT count(*) FROM feedback_comments)::int AS comments,
        (SELECT count(*) FROM releases)::int AS releases
    `);

    const problems = await client.query(`
      SELECT
        (SELECT count(*) FROM member_accounts
          WHERE community_id IS NOT NULL AND workspace_member_id IS NULL)::int AS unlinked_accounts,
        (SELECT count(*) FROM feedback_items f
          WHERE f.votes_count <> (SELECT count(*) FROM feedback_votes v WHERE v.feedback_id = f.id))::int AS vote_counter_mismatches,
        (SELECT count(*) FROM feedback_items f
          WHERE f.comments_count <> (
            SELECT count(*) FROM feedback_comments c
            WHERE c.feedback_id = f.id AND c.hidden_at IS NULL
          ))::int AS comment_counter_mismatches,
        (SELECT count(*) FROM feedback_comments c
          WHERE c.parent_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM feedback_comments p WHERE p.id = c.parent_id
          ))::int AS orphan_comment_parents
    `);

    console.log(
      JSON.stringify(
        {
          mode: APPLY ? "apply" : "dry-run",
          phases: results,
          source: source.rows[0],
          target: target.rows[0],
          problems: problems.rows[0],
        },
        null,
        2,
      ),
    );

    if (APPLY) {
      await client.query("COMMIT");
      console.log("[backfill] committed");
    } else {
      await client.query("ROLLBACK");
      console.log("[backfill] rolled back (pass --apply to commit)");
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error("[backfill] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
