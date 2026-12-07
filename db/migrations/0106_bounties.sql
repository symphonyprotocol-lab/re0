-- 0106_bounties: bounties (docs/design/bounties.md §6). Eight new tables -- the bounty, its hidden
-- questions, entries, blind test runs (and admins' trial runs) with their answers, appeals, the accounts
-- barred from bounties and the console's one settings row -- and, on existing tables:
-- `credit_grant.bounty_funded` and `clawed_back_entry_id`, the five bounty ledger reasons, the `bounty_run`
-- hold kind, the seven bounty notice kinds, one reward per entry and one fee hold per run.
--
-- The version already running is not affected: it writes none of the new values, and the new columns
-- have defaults. On existing tables, ADD COLUMN and DROP/ADD CONSTRAINT take an exclusive lock (no reads
-- or writes) on credit_grant, credit_entry, credit_hold and notice; the checks are added NOT VALID and
-- then validated, and the two partial unique indexes are built under a write lock on credit_entry and
-- credit_hold. Run one statement at a time (CI, the integration tests), each lock ends with its
-- statement: the exclusive ones are brief, and VALIDATE lets reads and writes go on while it scans. Run
-- in one transaction (`db:deploy`), every lock is held until the commit, so reads and writes on those
-- four tables wait for the whole migration. Every statement can run again, in one transaction or one
-- at a time.
CREATE TABLE IF NOT EXISTS "bounty" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"subject" text NOT NULL,
	"title" jsonb NOT NULL,
	"scope" jsonb NOT NULL,
	"brief" jsonb NOT NULL,
	"knowledge_points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lang" text NOT NULL,
	"reward_credits" bigint NOT NULL,
	"max_winners" integer NOT NULL,
	"budget_credits" bigint NOT NULL,
	"awarded_credits" bigint DEFAULT 0 NOT NULL,
	"slots_taken" integer DEFAULT 0 NOT NULL,
	"run_fee_credits" integer NOT NULL,
	"max_runs_per_user" integer NOT NULL,
	"run_cooldown_minutes" integer NOT NULL,
	"keep_public_days" integer NOT NULL,
	"pass_rule" jsonb NOT NULL,
	"answer_model" uuid,
	"grade_model" uuid,
	"locked_at" timestamp with time zone,
	"featured_at" timestamp with time zone,
	"deadline_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid,
	"published_by" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bounty_answer_model_model_config_id_fk" FOREIGN KEY ("answer_model") REFERENCES "public"."model_config"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_grade_model_model_config_id_fk" FOREIGN KEY ("grade_model") REFERENCES "public"."model_config"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_created_by_administrator_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_published_by_administrator_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_status_check" CHECK (status in ('draft', 'live', 'paused', 'full', 'ended', 'cancelled')),
	CONSTRAINT "bounty_subject_check" CHECK (subject in ('paleo', 'history', 'astro', 'botany', 'ling', 'law', 'other')),
	CONSTRAINT "bounty_lang_check" CHECK (lang in ('zh', 'en')),
	CONSTRAINT "bounty_places_check" CHECK (max_winners >= 1 and slots_taken between 0 and max_winners),
	CONSTRAINT "bounty_budget_check" CHECK (reward_credits > 0 and budget_credits = reward_credits * max_winners and awarded_credits between 0 and budget_credits),
	CONSTRAINT "bounty_rules_check" CHECK (run_fee_credits >= 0 and max_runs_per_user >= 1 and run_cooldown_minutes >= 0 and keep_public_days >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bounty_question" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bounty_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"kind" text DEFAULT 'answer' NOT NULL,
	"question" text NOT NULL,
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reference_answer" text DEFAULT '' NOT NULL,
	"rubric" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bounty_question_bounty_id_bounty_id_fk" FOREIGN KEY ("bounty_id") REFERENCES "public"."bounty"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "bounty_question_kind_check" CHECK (kind in ('answer', 'decline')),
	CONSTRAINT "bounty_question_ordinal_check" CHECK (ordinal between 1 and 10),
	CONSTRAINT "bounty_question_length_check" CHECK (char_length(question) between 1 and 300 and char_length(reference_answer) <= 4000 and cardinality(rubric) <= 6),
	CONSTRAINT "bounty_question_variants_check" CHECK (jsonb_typeof(variants) = 'array' and jsonb_array_length(variants) <= 3),
	CONSTRAINT "bounty_question_rubric_check" CHECK (array_position(rubric, null) is null and strpos(array_to_string(rubric, ''), chr(10)) = 0 and array_to_string(rubric, chr(10)) !~ ('[^' || chr(10) || ']{201}'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bounty_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bounty_id" uuid NOT NULL,
	"ree_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'entered' NOT NULL,
	"passing_run_id" uuid,
	"slot_held_until" timestamp with time zone,
	"review_due_at" timestamp with time zone,
	"review_note" text,
	"rejections" integer DEFAULT 0 NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"payout_hold_note" text,
	"awarded_by" uuid,
	"awarded_at" timestamp with time zone,
	"award_grant_id" uuid,
	"keep_public_until" timestamp with time zone,
	"keep_public_broken_at" timestamp with time zone,
	"clawed_back_credits" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "bounty_entry_bounty_id_bounty_id_fk" FOREIGN KEY ("bounty_id") REFERENCES "public"."bounty"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_entry_ree_id_ree_id_fk" FOREIGN KEY ("ree_id") REFERENCES "public"."ree"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_entry_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_entry_reviewed_by_administrator_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_entry_approved_by_administrator_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_entry_awarded_by_administrator_id_fk" FOREIGN KEY ("awarded_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_entry_award_grant_id_credit_grant_id_fk" FOREIGN KEY ("award_grant_id") REFERENCES "public"."credit_grant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_entry_status_check" CHECK (status in ('entered', 'pending_review', 'approved', 'awarded', 'rejected', 'withdrawn', 'disqualified')),
	CONSTRAINT "bounty_entry_award_check" CHECK ((status = 'awarded') = (award_grant_id is not null)),
	CONSTRAINT "bounty_entry_clawback_check" CHECK (clawed_back_credits >= 0 and rejections >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bounty_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bounty_id" uuid NOT NULL,
	"entry_id" uuid,
	"ree_id" uuid NOT NULL,
	"user_id" uuid,
	"trial_by" uuid,
	"status" text DEFAULT 'queued' NOT NULL,
	"slot_state" text DEFAULT 'held' NOT NULL,
	"fee_credits" integer NOT NULL,
	"hold_id" uuid,
	"seed" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"system_prompt" text DEFAULT '' NOT NULL,
	"passed_count" integer,
	"total_count" integer NOT NULL,
	"score" integer,
	"via" text DEFAULT 'web' NOT NULL,
	"api_key_id" uuid,
	"error_code" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"claimed_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"cooldown_notice" text,
	"cooldown_over_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bounty_run_bounty_id_bounty_id_fk" FOREIGN KEY ("bounty_id") REFERENCES "public"."bounty"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "bounty_run_entry_id_bounty_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."bounty_entry"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_run_ree_id_ree_id_fk" FOREIGN KEY ("ree_id") REFERENCES "public"."ree"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_run_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_run_trial_by_administrator_id_fk" FOREIGN KEY ("trial_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_run_hold_id_credit_hold_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."credit_hold"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_run_api_key_id_api_key_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_key"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "bounty_run_status_check" CHECK (status in ('queued', 'running', 'grading', 'passed', 'failed', 'error', 'cancelled')),
	CONSTRAINT "bounty_run_slot_check" CHECK (slot_state in ('held', 'kept', 'released', 'none')),
	CONSTRAINT "bounty_run_via_check" CHECK (via in ('web', 'mcp')),
	CONSTRAINT "bounty_run_cooldown_check" CHECK (cooldown_notice is null or (status = 'failed' and cooldown_notice in ('pending', 'sent', 'skipped'))),
	CONSTRAINT "bounty_run_trial_check" CHECK (case when trial_by is null then entry_id is not null and user_id is not null and slot_state <> 'none' else entry_id is null and user_id is null and fee_credits = 0 and hold_id is null and slot_state = 'none' and api_key_id is null end),
	CONSTRAINT "bounty_run_counts_check" CHECK (seed >= 0 and fee_credits >= 0 and total_count >= 0 and (passed_count is null or passed_count between 0 and total_count) and (score is null or score between 0 and 100))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bounty_run_answer" (
	"run_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"variant" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"text" text,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"grades" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"passed" boolean,
	"override" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "bounty_run_answer_run_id_bounty_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."bounty_run"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "bounty_run_answer_question_id_bounty_question_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."bounty_question"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "bounty_run_answer_run_id_question_id_pk" PRIMARY KEY("run_id","question_id"),
	CONSTRAINT "bounty_run_answer_state_check" CHECK (state in ('queued', 'answering', 'answered', 'no_answer', 'failed'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bounty_appeal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bounty_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"run_id" uuid,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"rejection_no" integer,
	"note" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decided_by" uuid,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "bounty_appeal_bounty_id_bounty_id_fk" FOREIGN KEY ("bounty_id") REFERENCES "public"."bounty"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_appeal_entry_id_bounty_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."bounty_entry"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_appeal_run_id_bounty_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."bounty_run"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_appeal_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_appeal_decided_by_administrator_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_appeal_kind_check" CHECK (kind in ('run', 'rejection')),
	CONSTRAINT "bounty_appeal_status_check" CHECK (status in ('open', 'upheld', 'overturned', 'partial')),
	CONSTRAINT "bounty_appeal_run_check" CHECK ((kind = 'run') = (run_id is not null) and (kind = 'rejection') = (rejection_no is not null)),
	CONSTRAINT "bounty_appeal_note_check" CHECK (char_length(note) between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bounty_ban" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"entry_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bounty_ban_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "bounty_ban_entry_id_bounty_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."bounty_entry"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_ban_created_by_administrator_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_ban_reason_check" CHECK (reason in ('keep_public', 'violation', 'multi_account'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bounty_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"max_open_budget" bigint DEFAULT 1000000 NOT NULL,
	"default_run_fee" integer DEFAULT 200 NOT NULL,
	"default_max_runs" integer DEFAULT 3 NOT NULL,
	"default_cooldown_minutes" integer DEFAULT 360 NOT NULL,
	"default_keep_public_days" integer DEFAULT 90 NOT NULL,
	"terms_confirmed_at" timestamp with time zone,
	"terms_confirmed_by" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bounty_settings_terms_confirmed_by_administrator_id_fk" FOREIGN KEY ("terms_confirmed_by") REFERENCES "public"."administrator"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bounty_settings_one_row_check" CHECK (id = 1),
	CONSTRAINT "bounty_settings_budget_check" CHECK (max_open_budget >= 0)
);
--> statement-breakpoint
ALTER TABLE "bounty_entry" DROP CONSTRAINT IF EXISTS "bounty_entry_passing_run_id_bounty_run_id_fk";
--> statement-breakpoint
ALTER TABLE "bounty_entry" ADD CONSTRAINT "bounty_entry_passing_run_id_bounty_run_id_fk" FOREIGN KEY ("passing_run_id") REFERENCES "public"."bounty_run"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "credit_grant" ADD COLUMN IF NOT EXISTS "bounty_funded" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "credit_grant" ADD COLUMN IF NOT EXISTS "clawed_back_entry_id" uuid;
--> statement-breakpoint
ALTER TABLE "credit_entry" DROP CONSTRAINT IF EXISTS "credit_entry_reason_check";
--> statement-breakpoint
ALTER TABLE "credit_entry" ADD CONSTRAINT "credit_entry_reason_check" CHECK (reason in ('welcome', 'knowledge_hold', 'knowledge_settle', 'knowledge_refund', 'query_hold', 'query_base', 'query_refund', 'query_fee_paid', 'query_fee_earned', 'purchase', 'refund', 'chargeback', 'debt_offset', 'expire', 'payout_hold', 'payout_release', 'payout_paid', 'video_script', 'video_export', 'admin_adjust', 'video_refund', 'verify_hold', 'verify_settle', 'verify_refund', 'synthesis_hold', 'synthesis_settle', 'synthesis_refund', 'storage_charge', 'redeem', 'chargeback_reverse', 'earned_void', 'earned_restore', 'invite_reward', 'invite_reward_gift', 'task_first_ree', 'task_first_question', 'task_first_comment', 'task_first_post', 'task_first_helpful', 'check_in', 'post_hold', 'post_settle', 'post_refund', 'ai_answer_hold', 'ai_answer_settle', 'ai_answer_refund', 'earned_convert', 'earned_converted', 'deduction_hold', 'deduction_paid', 'deduction_release', 'deduction_return', 'bounty_run_hold', 'bounty_run_fee', 'bounty_run_refund', 'bounty_reward', 'bounty_reward_clawback')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "credit_grant" DROP CONSTRAINT IF EXISTS "credit_grant_bounty_funded_check";
--> statement-breakpoint
ALTER TABLE "credit_grant" ADD CONSTRAINT "credit_grant_bounty_funded_check" CHECK (not bounty_funded or (not invite_funded and ((source = 'earned' and withdrawable_at is not null) or (source = 'pack' and converted_paid)))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "credit_grant" DROP CONSTRAINT IF EXISTS "credit_grant_clawed_back_check";
--> statement-breakpoint
ALTER TABLE "credit_grant" ADD CONSTRAINT "credit_grant_clawed_back_check" CHECK (clawed_back_entry_id is null or (bounty_funded and source = 'earned')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "credit_hold" DROP CONSTRAINT IF EXISTS "credit_hold_kind_check";
--> statement-breakpoint
ALTER TABLE "credit_hold" ADD CONSTRAINT "credit_hold_kind_check" CHECK (kind in ('chat', 'knowledge', 'video', 'payout', 'post', 'deduction', 'bounty_run')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "notice" DROP CONSTRAINT IF EXISTS "notice_kind_check";
--> statement-breakpoint
ALTER TABLE "notice" ADD CONSTRAINT "notice_kind_check" CHECK (kind in ('takedown', 'restore', 'credits_adjust', 'kyc', 'payout', 'role', 'verification', 'post_answered', 'post_quoted', 'post_paid_requests', 'post_followup', 'followup_answered', 'chats_removal', 'post_ai_answer', 'visitor_ask_paused', 'bounty_run_passed', 'bounty_run_failed', 'bounty_run_error', 'bounty_awarded', 'bounty_rejected', 'bounty_appeal_decided', 'bounty_cooldown_over')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "credit_entry" VALIDATE CONSTRAINT "credit_entry_reason_check";
--> statement-breakpoint
ALTER TABLE "credit_grant" VALIDATE CONSTRAINT "credit_grant_bounty_funded_check";
--> statement-breakpoint
ALTER TABLE "credit_grant" VALIDATE CONSTRAINT "credit_grant_clawed_back_check";
--> statement-breakpoint
ALTER TABLE "credit_hold" VALIDATE CONSTRAINT "credit_hold_kind_check";
--> statement-breakpoint
ALTER TABLE "notice" VALIDATE CONSTRAINT "notice_kind_check";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_slug_key" ON "bounty" USING btree ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_status_idx" ON "bounty" USING btree ("status","deadline_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_subject_idx" ON "bounty" USING btree ("subject","status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_featured_key" ON "bounty" USING btree ((true)) WHERE featured_at is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_appeal_run_key" ON "bounty_appeal" USING btree ("run_id") WHERE kind = 'run';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_appeal_rejection_key" ON "bounty_appeal" USING btree ("entry_id","rejection_no") WHERE kind = 'rejection';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_appeal_open_idx" ON "bounty_appeal" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_appeal_user_idx" ON "bounty_appeal" USING btree ("bounty_id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_entry_ree_key" ON "bounty_entry" USING btree ("bounty_id","ree_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_entry_user_key" ON "bounty_entry" USING btree ("bounty_id","user_id") WHERE status in ('entered', 'pending_review', 'approved', 'awarded');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_entry_ree_open_key" ON "bounty_entry" USING btree ("ree_id") WHERE status in ('entered', 'pending_review', 'approved');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_entry_review_idx" ON "bounty_entry" USING btree ("status","review_due_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_entry_user_idx" ON "bounty_entry" USING btree ("user_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_entry_ree_idx" ON "bounty_entry" USING btree ("ree_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_question_ordinal_key" ON "bounty_question" USING btree ("bounty_id","ordinal");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_run_open_key" ON "bounty_run" USING btree ("bounty_id","user_id") WHERE status in ('queued', 'running', 'grading');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_run_claim_idx" ON "bounty_run" USING btree ("status","claimed_at") WHERE status in ('queued', 'running', 'grading');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_run_entry_idx" ON "bounty_run" USING btree ("entry_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_run_user_idx" ON "bounty_run" USING btree ("bounty_id","user_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bounty_run_cooldown_idx" ON "bounty_run" USING btree ("finished_at") WHERE cooldown_notice = 'pending';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bounty_run_answer_position_key" ON "bounty_run_answer" USING btree ("run_id","position");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "credit_entry_bounty_reward_key" ON "credit_entry" USING btree ("ref_id") WHERE reason = 'bounty_reward';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "credit_hold_bounty_run_key" ON "credit_hold" USING btree ("ref_id") WHERE kind = 'bounty_run';
--> statement-breakpoint
INSERT INTO "bounty_settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
