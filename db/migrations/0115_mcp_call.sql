-- 0115_mcp_call: records of MCP calls, for their account's owner, and daily counts of requests
-- refused for no key or an unknown one (lib/services/mcp-calls.ts).
--
-- Two new tables and nothing else, so the version already running is not affected. Creating the
-- foreign keys briefly blocks writes to "user" and api_key. Every statement can run again, in one
-- transaction or one at a time.
CREATE TABLE IF NOT EXISTS "mcp_call" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"client_name" text,
	"tool" text NOT NULL,
	"effect" text NOT NULL,
	"ree_id" uuid,
	"result" text DEFAULT 'started' NOT NULL,
	"error_code" text,
	"cost_credits" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "mcp_call_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "mcp_call_key_id_api_key_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."api_key"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "mcp_call_tool_check" CHECK (tool ~ '^[a-z_]{1,40}$'),
	CONSTRAINT "mcp_call_effect_check" CHECK (effect in ('read', 'ask', 'write', 'unknown', 'connection')),
	CONSTRAINT "mcp_call_result_check" CHECK (result in ('started', 'ok', 'failed', 'rate_limited')),
	CONSTRAINT "mcp_call_error_check" CHECK (error_code ~ '^[a-z_]{1,40}$'),
	CONSTRAINT "mcp_call_client_check" CHECK (client_name ~ '^[a-z-]{1,40}$')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_unauthorized" (
	"day" date NOT NULL,
	"reason" text NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "mcp_unauthorized_day_reason_pk" PRIMARY KEY("day","reason"),
	CONSTRAINT "mcp_unauthorized_reason_check" CHECK (reason in ('missing_key', 'unknown_key'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_call_user_idx" ON "mcp_call" USING btree ("user_id","created_at","id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_call_key_idx" ON "mcp_call" USING btree ("key_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_call_created_idx" ON "mcp_call" USING btree ("created_at");
