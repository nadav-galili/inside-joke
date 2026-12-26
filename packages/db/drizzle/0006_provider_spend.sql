CREATE TABLE "provider_spend" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"amount_usd" numeric(10, 4) NOT NULL,
	"paid" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "spend_logged" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "provider_spend_at_idx" ON "provider_spend" USING btree ("at");--> statement-breakpoint
-- What was spent before this table existed, in one statement so no job is copied but not marked.
WITH "copied" AS (
	UPDATE "generation_jobs" SET "spend_logged" = true
	WHERE "status" = 'done'
	RETURNING "video_id", "cost_usd", "updated_at"
)
INSERT INTO "provider_spend" ("at", "amount_usd", "paid")
SELECT "copied"."updated_at", "copied"."cost_usd", coalesce("orders"."provider" <> 'test', not "videos"."watermarked")
FROM "copied"
JOIN "videos" ON "videos"."id" = "copied"."video_id"
LEFT JOIN "orders" ON "orders"."id" = "videos"."order_id"
WHERE "copied"."cost_usd" > 0;
