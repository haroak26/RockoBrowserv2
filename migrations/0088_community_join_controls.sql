-- Private communities can close their waitlist door. The flag lives in the
-- community config so it saves with the rest of the access settings. Existing
-- communities keep admitting confirmed waitlist members; new communities start
-- closed until the owner turns the toggle on.
SET search_path TO public;

UPDATE "communities"
SET "config" = jsonb_set("config", '{allowWaitlistJoin}', 'true'::jsonb, true)
WHERE NOT ("config" ? 'allowWaitlistJoin');
