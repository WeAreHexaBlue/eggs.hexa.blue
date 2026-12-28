CREATE TABLE "auto_drop_claim" (
	"message_id" bigint PRIMARY KEY NOT NULL,
	"guild_id" bigint NOT NULL,
	"egg_id" integer NOT NULL,
	"claimed_by_user_id" bigint NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auto_drop_claim" ADD CONSTRAINT "auto_drop_claim_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "public"."guild"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_drop_claim" ADD CONSTRAINT "auto_drop_claim_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_drop_claim" ADD CONSTRAINT "auto_drop_claim_user_id_fkey" FOREIGN KEY ("claimed_by_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_auto_drop_claim_guild" ON "auto_drop_claim" USING btree ("guild_id" int8_ops);