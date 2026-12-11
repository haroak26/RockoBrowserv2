UPDATE "broadcast_recipients"
SET "opened_at" = NULL
WHERE "opened_at" IS NOT NULL
  AND "sent_at" IS NOT NULL
  AND "opened_at" < "sent_at" + interval '60 seconds';

UPDATE "broadcasts" b
SET "open_count" = COALESCE(counts.count, 0)
FROM (
  SELECT b2."id", count(r."id") FILTER (WHERE r."opened_at" IS NOT NULL)::int AS count
  FROM "broadcasts" b2
  LEFT JOIN "broadcast_recipients" r ON r."broadcast_id" = b2."id"
  GROUP BY b2."id"
) counts
WHERE b."id" = counts."id";
