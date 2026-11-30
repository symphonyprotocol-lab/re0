-- 0103_admin_recovery: recovery links for administrators (docs/admin-recovery.md,
-- scripts/admin-recovery.ts). One row per account; only the token's digest is stored.
--
-- A new table and nothing else, so the version already running is not affected. Creating the foreign
-- key briefly blocks writes to administrator. Every statement can run again, in one transaction or
-- one at a time.
CREATE TABLE IF NOT EXISTS "admin_recovery" (
	"administrator_id" uuid PRIMARY KEY NOT NULL,
	"recovery_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_digest" text,
	"expires_at" timestamp with time zone NOT NULL,
	"frozen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_recovery_administrator_id_administrator_id_fk" FOREIGN KEY ("administrator_id") REFERENCES "public"."administrator"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "admin_recovery_kind_check" CHECK (kind in ('reset', 'enable'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "admin_recovery_token_key" ON "admin_recovery" USING btree ("token_digest");
