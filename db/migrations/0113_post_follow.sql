-- 0113_post_follow: "有答案时通知我" and "我的 Ree 能答" on an unanswered public post (mock-up v48).
-- `post_follow`: one row per follower and post; the follower is told once, when a Ree's answer to the
-- post can first be read (notice kind `post_follow_answered`), and the row goes then. Moving the post
-- to the trash drops its rows. `post_answer.offered`: a Ree its owner offered, waiting for the post's
-- author to agree (notice kind `post_ree_offer`). Only adds: a table, its index, a column with a
-- constant default (no rewrite) and two notice kinds. Every statement can run again.
CREATE TABLE IF NOT EXISTS "post_follow" (
	"user_id" uuid NOT NULL,
	"post_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_follow_user_id_post_id_pk" PRIMARY KEY("user_id","post_id")
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'post_follow'::regclass AND conname = 'post_follow_user_id_user_id_fk') THEN
    ALTER TABLE "post_follow" ADD CONSTRAINT "post_follow_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'post_follow'::regclass AND conname = 'post_follow_post_id_post_id_fk') THEN
    ALTER TABLE "post_follow" ADD CONSTRAINT "post_follow_post_id_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."post"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_follow_post_idx" ON "post_follow" USING btree ("post_id");--> statement-breakpoint
ALTER TABLE "post_answer" ADD COLUMN IF NOT EXISTS "offered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notice" DROP CONSTRAINT IF EXISTS "notice_kind_check";--> statement-breakpoint
ALTER TABLE "notice" ADD CONSTRAINT "notice_kind_check" CHECK (kind in ('takedown', 'restore', 'credits_adjust', 'kyc', 'payout', 'role', 'verification', 'post_answered', 'post_quoted', 'post_paid_requests', 'post_followup', 'followup_answered', 'chats_removal', 'post_ai_answer', 'visitor_ask_paused', 'bounty_run_passed', 'bounty_run_failed', 'bounty_run_error', 'bounty_awarded', 'bounty_rejected', 'bounty_appeal_decided', 'bounty_cooldown_over', 'post_follow_answered', 'post_ree_offer')) NOT VALID;--> statement-breakpoint
ALTER TABLE "notice" VALIDATE CONSTRAINT "notice_kind_check";
