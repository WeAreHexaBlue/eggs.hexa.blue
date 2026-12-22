CREATE TABLE "guild_supporter_boost" (
	"user_id" bigint PRIMARY KEY NOT NULL,
	"guild_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"switched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guild" ADD COLUMN "eggboard_emoji" varchar(64);--> statement-breakpoint
ALTER TABLE "guild" ADD COLUMN "auto_drop_channel_id" bigint;--> statement-breakpoint
ALTER TABLE "guild" ADD COLUMN "auto_drop_interval_hours" integer;--> statement-breakpoint
ALTER TABLE "guild" ADD COLUMN "auto_drop_last_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guild_supporter_boost" ADD CONSTRAINT "guild_supporter_boost_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guild_supporter_boost" ADD CONSTRAINT "guild_supporter_boost_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "public"."guild"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_guild_supporter_boost_guild" ON "guild_supporter_boost" USING btree ("guild_id" int8_ops);--> statement-breakpoint
ALTER TABLE "guild" ADD CONSTRAINT "chk_guild_auto_drop_interval" CHECK ("guild"."auto_drop_interval_hours" IS NULL OR "guild"."auto_drop_interval_hours" IN (3, 6, 12, 24));