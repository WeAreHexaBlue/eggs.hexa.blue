CREATE TABLE "notification" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"egg_id" integer,
	"kind" varchar(32) NOT NULL,
	"threshold" integer DEFAULT 0 NOT NULL,
	"read_at" timestamp with time zone,
	"dm_sent_at" timestamp with time zone,
	"dm_failed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "notify_web" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "notify_dm" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "notify_collections" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "notify_votes" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "notify_eggboard_secret" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "notify_battle_wins" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uidx_notification_dedupe" ON "notification" USING btree ("user_id" int8_ops,"egg_id" int4_ops,"kind" text_ops,"threshold" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_notification_user_created" ON "notification" USING btree ("user_id" int8_ops,"created_at" timestamptz_ops);--> statement-breakpoint
CREATE INDEX "idx_notification_dm_pending" ON "notification" USING btree ("dm_sent_at" timestamptz_ops,"dm_failed" bool_ops,"created_at" timestamptz_ops);