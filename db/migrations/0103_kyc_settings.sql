-- 0103_kyc_settings: the identity verification availability switch. Additive: one empty table.
-- No row means closed and the column defaults to closed, so submissions are closed after this
-- migration until the owner opens them in the console. Nothing here opens them.
CREATE TABLE "kyc_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"open" boolean DEFAULT false NOT NULL,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kyc_settings_singleton_check" CHECK (id = 1)
);
--> statement-breakpoint
ALTER TABLE "kyc_settings" ADD CONSTRAINT "kyc_settings_updated_by_administrator_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."administrator"("id") ON DELETE set null ON UPDATE no action;