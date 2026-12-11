-- Retire the historical, repository-visible platform-admin password.
-- Provision a fresh credential with scripts/set-admin-password.ts before
-- signing into /private/admin.
UPDATE "platform_admin"
SET "password_hash" = 'admin_unusable',
    "password_enc" = NULL,
    "updated_at" = now()
WHERE "id" = 1
  AND "password_hash" = '4585fe442172121790087afcaf76d6d5fd6729f52496efa6981dd68483c50e9e61067a4bb265b0c78b8eb7e456536a80030c1125a1ef3afdeb98dce474e61ca4.3ccb9ebe119953591895b529d71bee5a';
