-- 0116_admin_audit_append_only: the site's account may read and add console audit rows, but no
-- longer change or remove them, so a write run from the console's SQL page cannot rewrite the
-- record of earlier runs (lib/services/admin-sql.ts). The site never updates or deletes them.
-- deploy/database/app-grants.sql leaves the same out when it is run again.
--
-- Only where the account re0_app exists (the self-hosted server). Takes away rights and nothing
-- else: no table or row changes, so the version already running is not affected. Can run again.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 're0_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "admin_audit" FROM re0_app;
    -- Only the table's owner can take the rights away; run by anyone else, REVOKE only warns.
    IF has_table_privilege('re0_app', 'admin_audit', 'DELETE') OR has_table_privilege('re0_app', 'admin_audit', 'UPDATE') THEN
      RAISE WARNING 're0_app can still change admin_audit: run deploy/database/app-grants.sql as the superuser';
    END IF;
  END IF;
END $$;
