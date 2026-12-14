-- 0117_admin_audit_guard: console audit rows stay append-only for the site's account, by a trigger
-- instead of missing rights. 0116 took UPDATE and DELETE on admin_audit away from re0_app, but the
-- server's deploy checks that re0_app holds select, insert, update and delete on every public
-- table, and refused the release. So re0_app gets those two rights back here, and the trigger
-- refuses any UPDATE, DELETE or TRUNCATE of admin_audit by an account that is neither the table's
-- owner (migrations) nor a superuser, so a write run from the console's SQL page still cannot
-- rewrite the record of earlier runs (lib/services/admin-sql.ts). The site never changes or
-- removes these rows. TRUNCATE stays taken away (0116); the deploy does not check it.
--
-- Adds a function and a trigger and grants rights: no table or row changes. Can run again.
CREATE OR REPLACE FUNCTION "admin_audit_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RAISE EXCEPTION 'admin_audit rows can only be added' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "admin_audit_append_only" ON "admin_audit";
--> statement-breakpoint
CREATE TRIGGER "admin_audit_append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "admin_audit" FOR EACH STATEMENT EXECUTE FUNCTION "admin_audit_append_only"();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 're0_app') THEN
    GRANT UPDATE, DELETE ON TABLE "admin_audit" TO re0_app;
  END IF;
END $$;
