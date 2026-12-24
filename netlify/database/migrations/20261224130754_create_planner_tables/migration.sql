CREATE TABLE "daily_plans" (
	"owner" text,
	"day" text,
	"revision" integer NOT NULL,
	"plan" jsonb NOT NULL,
	CONSTRAINT "daily_plans_pkey" PRIMARY KEY("owner","day")
);
--> statement-breakpoint
CREATE TABLE "focus_sessions" (
	"owner" text,
	"id" uuid,
	"day" text NOT NULL,
	CONSTRAINT "focus_sessions_pkey" PRIMARY KEY("owner","id")
);
--> statement-breakpoint
CREATE INDEX "focus_sessions_owner_day_idx" ON "focus_sessions" ("owner","day");