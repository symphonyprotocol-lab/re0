-- 0107_self_test: the pre-publish check and self-test (docs/design/self-test.md §8). Four new tables --
-- the source policy (seeded with two rules), self-tests, their questions, and one record per publish --
-- and, on existing tables: `knowledge.added_via_key`, the three self-test ledger reasons, the
-- `self_test` hold kind and one fee hold per self-test.
--
-- The version already running is not affected: it writes none of the new values, and the new column is
-- nullable with no default. On existing tables, ADD COLUMN and DROP/ADD CONSTRAINT take an exclusive
-- lock on knowledge, credit_entry and credit_hold; the checks and the foreign key are added NOT VALID
-- and then validated, and the partial unique index is built under a write lock on credit_hold. Run one
-- statement at a time (CI, the integration tests), each lock ends with its statement; run in one
-- transaction (`db:deploy`), every lock is held until the commit. Every statement can run again, in one
-- transaction or one at a time.
CREATE TABLE IF NOT EXISTS "source_policy" (
	"domain" text PRIMARY KEY NOT NULL,
	"rule" text NOT NULL,
	"credit_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "source_policy_updated_by_administrator_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "source_policy_rule_check" CHECK (rule in ('deny', 'attribution', 'allow')),
	CONSTRAINT "source_policy_domain_check" CHECK (domain = lower(domain) and domain !~ '^www[.]' and domain ~ '^[a-z0-9-]+([.][a-z0-9-]+)*$'),
	CONSTRAINT "source_policy_credit_check" CHECK (rule <> 'attribution' or (cardinality(credit_names) >= 1 and array_position(credit_names, null) is null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ree_self_test" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "ree_self_test_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"ree_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"via" text DEFAULT 'web' NOT NULL,
	"api_key_id" uuid,
	"status" text DEFAULT 'queued' NOT NULL,
	"error_code" text,
	"seed" integer NOT NULL,
	"lang" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"fee_credits" integer NOT NULL,
	"hold_id" uuid,
	"answer_passed" integer,
	"decline_passed" integer,
	"passed" boolean,
	"attempts" integer DEFAULT 0 NOT NULL,
	"claimed_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ree_self_test_ree_id_ree_id_fk" FOREIGN KEY ("ree_id") REFERENCES "public"."ree"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ree_self_test_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ree_self_test_api_key_id_api_key_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_key"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "ree_self_test_hold_id_credit_hold_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."credit_hold"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ree_self_test_status_check" CHECK (status in ('queued', 'generating', 'answering', 'grading', 'passed', 'failed', 'error', 'cancelled')),
	CONSTRAINT "ree_self_test_via_check" CHECK (via in ('web', 'mcp')),
	CONSTRAINT "ree_self_test_key_check" CHECK (via = 'mcp' or api_key_id is null),
	CONSTRAINT "ree_self_test_error_check" CHECK ((error_code is null) = (status not in ('error', 'cancelled')) and (error_code is null or error_code in ('generation_failed', 'answer_failed', 'grade_failed', 'timeout', 'ree_gone'))),
	CONSTRAINT "ree_self_test_lang_check" CHECK (lang in ('zh', 'en')),
	CONSTRAINT "ree_self_test_result_check" CHECK (seed >= 0 and fee_credits >= 0 and (passed is null) = (status not in ('passed', 'failed')) and (passed is null or passed = (status = 'passed')))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ree_self_test_item" (
	"test_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"question" text NOT NULL,
	"from_sample" boolean DEFAULT false NOT NULL,
	"basis" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"answer" text,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"passed" boolean,
	"reason" text,
	"grades" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ree_self_test_item_test_id_ree_self_test_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."ree_self_test"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "ree_self_test_item_test_id_position_pk" PRIMARY KEY("test_id","position"),
	CONSTRAINT "ree_self_test_item_kind_check" CHECK (kind in ('answer', 'decline')),
	CONSTRAINT "ree_self_test_item_state_check" CHECK (state in ('queued', 'answering', 'answered', 'no_answer', 'declined', 'graded', 'failed')),
	CONSTRAINT "ree_self_test_item_text_check" CHECK (position between 1 and 10 and char_length(question) between 1 and 300 and (reason is null or char_length(reason) <= 300))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ree_publish_check" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ree_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"via" text DEFAULT 'web' NOT NULL,
	"api_key_id" uuid,
	"self_test_id" uuid NOT NULL,
	"self_test_passed" boolean NOT NULL,
	"forced" boolean DEFAULT false NOT NULL,
	"upload_rights" boolean,
	"uploads" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seed_posts" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ree_publish_check_ree_id_ree_id_fk" FOREIGN KEY ("ree_id") REFERENCES "public"."ree"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ree_publish_check_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ree_publish_check_api_key_id_api_key_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_key"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "ree_publish_check_self_test_id_ree_self_test_id_fk" FOREIGN KEY ("self_test_id") REFERENCES "public"."ree_self_test"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ree_publish_check_via_check" CHECK (via in ('web', 'mcp')),
	CONSTRAINT "ree_publish_check_key_check" CHECK (via = 'mcp' or api_key_id is null),
	CONSTRAINT "ree_publish_check_forced_check" CHECK (not forced or not self_test_passed),
	CONSTRAINT "ree_publish_check_uploads_check" CHECK ((upload_rights is null) = (jsonb_array_length(uploads) = 0) and (upload_rights is null or upload_rights))
);
--> statement-breakpoint
INSERT INTO "source_policy" ("domain", "rule", "credit_names", "reason") VALUES
	('mas.gov.sg', 'deny', '{}'::text[], 'mas.gov.sg’s terms forbid republishing its content.'),
	('sso.agc.gov.sg', 'attribution', '{"Singapore Statutes Online","sso.agc.gov.sg"}'::text[], 'Singapore Statutes Online allows reuse with attribution.')
ON CONFLICT ("domain") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "knowledge" ADD COLUMN IF NOT EXISTS "added_via_key" uuid;
--> statement-breakpoint
ALTER TABLE "knowledge" DROP CONSTRAINT IF EXISTS "knowledge_added_via_key_api_key_id_fk";
--> statement-breakpoint
ALTER TABLE "knowledge" ADD CONSTRAINT "knowledge_added_via_key_api_key_id_fk" FOREIGN KEY ("added_via_key") REFERENCES "public"."api_key"("id") ON DELETE set null ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "credit_entry" DROP CONSTRAINT IF EXISTS "credit_entry_reason_check";
--> statement-breakpoint
ALTER TABLE "credit_entry" ADD CONSTRAINT "credit_entry_reason_check" CHECK (reason in ('welcome', 'knowledge_hold', 'knowledge_settle', 'knowledge_refund', 'query_hold', 'query_base', 'query_refund', 'query_fee_paid', 'query_fee_earned', 'purchase', 'refund', 'chargeback', 'debt_offset', 'expire', 'payout_hold', 'payout_release', 'payout_paid', 'video_script', 'video_export', 'admin_adjust', 'video_refund', 'verify_hold', 'verify_settle', 'verify_refund', 'synthesis_hold', 'synthesis_settle', 'synthesis_refund', 'storage_charge', 'redeem', 'chargeback_reverse', 'earned_void', 'earned_restore', 'invite_reward', 'invite_reward_gift', 'task_first_ree', 'task_first_question', 'task_first_comment', 'task_first_post', 'task_first_helpful', 'check_in', 'post_hold', 'post_settle', 'post_refund', 'ai_answer_hold', 'ai_answer_settle', 'ai_answer_refund', 'earned_convert', 'earned_converted', 'deduction_hold', 'deduction_paid', 'deduction_release', 'deduction_return', 'bounty_run_hold', 'bounty_run_fee', 'bounty_run_refund', 'bounty_reward', 'bounty_reward_clawback', 'self_test_hold', 'self_test_fee', 'self_test_refund')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "credit_hold" DROP CONSTRAINT IF EXISTS "credit_hold_kind_check";
--> statement-breakpoint
ALTER TABLE "credit_hold" ADD CONSTRAINT "credit_hold_kind_check" CHECK (kind in ('chat', 'knowledge', 'video', 'payout', 'post', 'deduction', 'bounty_run', 'self_test')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "knowledge" VALIDATE CONSTRAINT "knowledge_added_via_key_api_key_id_fk";
--> statement-breakpoint
ALTER TABLE "credit_entry" VALIDATE CONSTRAINT "credit_entry_reason_check";
--> statement-breakpoint
ALTER TABLE "credit_hold" VALIDATE CONSTRAINT "credit_hold_kind_check";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ree_publish_check_ree_idx" ON "ree_publish_check" USING btree ("ree_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ree_publish_check_forced_idx" ON "ree_publish_check" USING btree ("created_at") WHERE forced;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ree_self_test_number_key" ON "ree_self_test" USING btree ("number");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ree_self_test_open_key" ON "ree_self_test" USING btree ("ree_id") WHERE status in ('queued', 'generating', 'answering', 'grading');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ree_self_test_ree_idx" ON "ree_self_test" USING btree ("ree_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ree_self_test_claim_idx" ON "ree_self_test" USING btree ("status","claimed_at") WHERE status in ('queued', 'generating', 'answering', 'grading');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "credit_hold_self_test_key" ON "credit_hold" USING btree ("ref_id") WHERE kind = 'self_test';
