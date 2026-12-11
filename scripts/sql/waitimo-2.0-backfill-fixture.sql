-- Waitimo 2.0 backfill fixture (Phase 0, P0.5).
-- Run only against a disposable database after drizzle push and
-- scripts/sql/waitimo-2.0-foundation.sql.
--
-- Scenarios covered:
-- - one email across two waitlists (workspace member dedup)
-- - mixed-case duplicate email on the same waitlist (entry dedup)
-- - direct member account with no waitlist row
-- - product-user authored post whose email matches a member
-- - anonymous post, threaded comments, likes from member and user
-- - owner-only feedback mirror (merged) + owner-only item with no source
-- - roadmap, changelog, widget submission

SET search_path TO public;

INSERT INTO users (id, public_id, username, email, password, display_name)
VALUES
  ('88888888-8888-4888-8888-888888888888', 'pub_owner_one', 'ownerone', 'owner@one.test', 'x', 'Owner One'),
  ('99999999-9999-4999-8999-999999999999', 'pub_product', 'productuser', 'product@example.com', 'x', 'Product User'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'pub_owner_two', 'ownertwo', 'owner@two.test', 'x', 'Owner Two')
ON CONFLICT (id) DO NOTHING;

INSERT INTO projects (id, owner_id, name, slug)
VALUES
  ('11111111-1111-4111-8111-111111111111', '88888888-8888-4888-8888-888888888888', 'Workspace One', 'workspace-one'),
  ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Workspace Two', 'workspace-two')
ON CONFLICT (id) DO NOTHING;

INSERT INTO communities (id, project_id, created_by, name, slug)
VALUES
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', '88888888-8888-4888-8888-888888888888', 'Workspace One', 'workspace-one'),
  ('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Workspace Two', 'workspace-two')
ON CONFLICT (id) DO NOTHING;

INSERT INTO waitlists (id, project_id, created_by, community_id, name, slug)
VALUES
  ('55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', '88888888-8888-4888-8888-888888888888', '33333333-3333-4333-8333-333333333333', 'Main waitlist', 'main'),
  ('66666666-6666-4666-8666-666666666666', '11111111-1111-4111-8111-111111111111', '88888888-8888-4888-8888-888888888888', '33333333-3333-4333-8333-333333333333', 'Beta waitlist', 'beta'),
  ('77777777-7777-4777-8777-777777777777', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '44444444-4444-4444-8444-444444444444', 'Two waitlist', 'two')
ON CONFLICT (id) DO NOTHING;

INSERT INTO members (
  id, waitlist_id, email, name, position, referral_code, source, status,
  confirmed_at, unsubscribed_at, unsubscribe_token, created_at
)
VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '55555555-5555-4555-8555-555555555555', 'alice@example.com', 'Alice', 1, 'REFALICE1', 'website', 'confirmed', '2026-10-01T10:00:00Z', NULL, 'unsub-alice-1', '2026-10-01T09:00:00Z'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '55555555-5555-4555-8555-555555555555', 'bob@example.com', 'Bob', 2, 'REFBOB1', 'website', 'pending', NULL, NULL, 'unsub-bob-1', '2026-10-02T09:00:00Z'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '66666666-6666-4666-8666-666666666666', 'Alice@Example.com', 'Alice', 1, 'REFALICE2', 'referral', 'confirmed', '2026-10-03T10:00:00Z', NULL, 'unsub-alice-2', '2026-10-03T09:00:00Z'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', '55555555-5555-4555-8555-555555555555', '  ALICE@example.com ', 'Alice duplicate', 3, 'REFALICEDUP', 'website', 'pending', NULL, NULL, 'unsub-alice-dup', '2026-10-04T09:00:00Z'),
  ('ffffffff-ffff-4fff-8fff-ffffffffffff', '55555555-5555-4555-8555-555555555555', 'product@example.com', 'Product User', 4, 'REFPRODUCT', 'website', 'confirmed', '2026-10-05T10:00:00Z', NULL, 'unsub-product', '2026-10-05T09:00:00Z'),
  ('1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a', '77777777-7777-4777-8777-777777777777', 'carol@example.com', 'Carol', 1, 'REFCAROL', 'website', 'confirmed', '2026-10-06T10:00:00Z', '2026-10-07T10:00:00Z', 'unsub-carol', '2026-10-06T09:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO member_accounts (
  id, community_id, email, name, password, direct_member, last_login_at, created_at
)
VALUES
  ('2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b', '33333333-3333-4333-8333-333333333333', 'alice@example.com', 'Alice Account', 'x', false, '2026-10-10T10:00:00Z', '2026-10-01T09:00:00Z'),
  ('3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c', '33333333-3333-4333-8333-333333333333', 'direct@example.com', 'Direct Member', 'x', true, '2026-10-11T10:00:00Z', '2026-10-09T09:00:00Z'),
  ('4d4d4d4d-4d4d-4d4d-8d4d-4d4d4d4d4d4d', '33333333-3333-4333-8333-333333333333', 'product@example.com', 'Product Account', 'x', false, '2026-10-09T10:00:00Z', '2026-10-05T09:00:00Z'),
  ('5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e', '44444444-4444-4444-8444-444444444444', 'carol@example.com', 'Carol Account', 'x', false, '2026-10-08T10:00:00Z', '2026-10-06T09:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO community_posts (
  id, community_id, created_by, member_id, author_name, anonymous, title, body,
  tag, pinned, status, votes, created_at, updated_at
)
VALUES
  ('6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f', '33333333-3333-4333-8333-333333333333', NULL, '2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b', 'Alice', false, 'Login crashes', 'The login button crashes on mobile.', 'Bug', false, 'planned', 3, '2026-10-10T11:00:00Z', '2026-10-12T11:00:00Z'),
  ('7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', '33333333-3333-4333-8333-333333333333', '99999999-9999-4999-8999-999999999999', NULL, 'Product User', false, 'Please add API keys', 'I want to create keys from the dashboard.', 'Feature request', false, 'pending', 1, '2026-10-11T11:00:00Z', '2026-10-11T11:00:00Z'),
  ('8b8b8b8b-8b8b-4b8b-8b8b-8b8b8b8b8b8b', '44444444-4444-4444-8444-444444444444', NULL, '5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e', 'Carol', true, 'Scheduled export shipped', 'Export is live.', 'Feedback', false, 'shipped', 0, '2026-10-08T11:00:00Z', '2026-10-09T11:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO community_post_likes (id, post_id, user_id, member_id, created_at)
VALUES
  ('9c9c9c9c-9c9c-4c9c-8c9c-9c9c9c9c9c9c', '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f', '99999999-9999-4999-8999-999999999999', NULL, '2026-10-10T12:00:00Z'),
  ('adadadad-adad-4dad-8dad-adadadadadad', '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f', NULL, '3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c', '2026-10-10T13:00:00Z'),
  ('bebebebe-bebe-4ebe-8ebe-bebebebebebe', '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f', NULL, '2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b', '2026-10-10T14:00:00Z'),
  ('cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcfcf', '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', NULL, '3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c', '2026-10-11T12:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO community_post_comments (
  id, post_id, parent_id, author_user_id, member_id, author_name, body, created_at
)
VALUES
  ('d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0', '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f', NULL, NULL, '3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c', 'Direct Member', 'Same on iOS.', '2026-10-10T15:00:00Z'),
  ('e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1', '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f', 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0', NULL, '2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b', 'Alice', 'Thanks, reproducing now.', '2026-10-10T16:00:00Z'),
  ('f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2', '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', NULL, '88888888-8888-4888-8888-888888888888', NULL, 'Owner One', 'Planned for next month.', '2026-10-11T13:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO community_feedback_items (
  id, community_id, source_post_id, kind, title, body, author_name, status, votes, origin, created_at, updated_at
)
VALUES
  ('a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3', '33333333-3333-4333-8333-333333333333', '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f', 'bug', 'Login crashes on mobile', 'The login button crashes on mobile.', 'Alice', 'in_progress', 3, 'auto', '2026-10-10T11:00:00Z', '2026-10-13T11:00:00Z'),
  ('b4b4b4b4-b4b4-4b4b-8b4b-b4b4b4b4b4b4', '33333333-3333-4333-8333-333333333333', '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', 'feature_request', 'API keys', '', 'Product User', 'pending', 1, 'auto', '2026-10-11T11:00:00Z', '2026-10-11T11:00:00Z'),
  ('c5c5c5c5-c5c5-4c5c-8c5c-c5c5c5c5c5c5', '33333333-3333-4333-8333-333333333333', NULL, 'feedback', 'Internal: pricing copy', 'Review pricing page claims.', 'Owner One', 'pending', 0, 'manual', '2026-10-09T11:00:00Z', '2026-10-09T11:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO community_roadmap_items (
  id, community_id, created_by, title, body, tag, stage, position, created_at, updated_at
)
VALUES
  ('d6d6d6d6-d6d6-4d6d-8d6d-d6d6d6d6d6d6', '33333333-3333-4333-8333-333333333333', '88888888-8888-4888-8888-888888888888', 'Dark mode', 'A proper dark theme.', 'Design', 'in_progress', 0, '2026-10-01T11:00:00Z', '2026-10-02T11:00:00Z'),
  ('e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7', '33333333-3333-4333-8333-333333333333', '88888888-8888-4888-8888-888888888888', 'API keys', 'Create workspace keys.', 'Developer', 'complete', 1, '2026-10-01T12:00:00Z', '2026-10-03T12:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO community_changelog_entries (
  id, community_id, created_by, date, tag, title, body, points, published, scheduled_at, created_at, updated_at
)
VALUES
  ('f8f8f8f8-f8f8-4f8f-8f8f-f8f8f8f8f8f8', '33333333-3333-4333-8333-333333333333', '88888888-8888-4888-8888-888888888888', '2026-10-01', 'New', 'Launch', 'The first release.', '["A", "B"]'::jsonb, true, NULL, '2026-10-01T10:00:00Z', '2026-10-01T10:00:00Z'),
  ('a9a9a9a9-a9a9-4a9a-8a9a-a9a9a9a9a9a9', '33333333-3333-4333-8333-333333333333', '88888888-8888-4888-8888-888888888888', '2026-11-01', 'Improvement', 'Scheduled release', 'Not out yet.', '[]'::jsonb, false, '2026-11-01T10:00:00Z', '2026-10-02T10:00:00Z', '2026-10-02T10:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO widgets (id, project_id, embed_key, status, config)
VALUES
  ('b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0', '11111111-1111-4111-8111-111111111111', 'embed-key-one', 'enabled', '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO widget_submissions (id, widget_id, stack, message, status, created_at)
VALUES
  ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0', 'Bug', E'Button breaks on submit\nSteps: open widget, submit.', 'new', '2026-10-12T10:00:00Z')
ON CONFLICT (id) DO NOTHING;
