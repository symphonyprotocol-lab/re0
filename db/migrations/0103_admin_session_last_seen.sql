-- 0103_admin_session_last_seen: when a console session was last active, for the 30-minute idle
-- sign-out; expires_at stays the 8-hour cap. Sessions open now start their 30 minutes at this
-- migration. The default is evaluated once, so no table rewrite, and it keeps an older deployment
-- (Instant Rollback) able to open sessions. Can run again.
ALTER TABLE "admin_session" ADD COLUMN IF NOT EXISTS "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL;