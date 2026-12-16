-- 0119_payout_destination_notice: the payout destination change notice. A user is told, in the app,
-- each time their PayPal payout email or USDT (TRC20) payout address is set or changed (notice kind
-- `payout_destination`). Only adds a notice kind: the check is replaced NOT VALID and then validated,
-- so existing rows are not rewritten. The version already running writes no such notice. Every
-- statement can run again, in one transaction or one at a time.
ALTER TABLE "notice" DROP CONSTRAINT IF EXISTS "notice_kind_check";--> statement-breakpoint
ALTER TABLE "notice" ADD CONSTRAINT "notice_kind_check" CHECK (kind in ('takedown', 'restore', 'credits_adjust', 'kyc', 'payout', 'role', 'verification', 'post_answered', 'post_quoted', 'post_paid_requests', 'post_followup', 'followup_answered', 'chats_removal', 'post_ai_answer', 'visitor_ask_paused', 'bounty_run_passed', 'bounty_run_failed', 'bounty_run_error', 'bounty_awarded', 'bounty_rejected', 'bounty_appeal_decided', 'bounty_cooldown_over', 'post_follow_answered', 'post_ree_offer', 'payout_destination')) NOT VALID;--> statement-breakpoint
ALTER TABLE "notice" VALIDATE CONSTRAINT "notice_kind_check";
