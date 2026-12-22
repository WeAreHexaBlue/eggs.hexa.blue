CREATE TABLE "user_favorite_eggs" (
	"user_id" bigint NOT NULL,
	"egg_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_showcase_eggs" (
	"user_id" bigint NOT NULL,
	"egg_id" integer NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_favorite_eggs" ADD CONSTRAINT "user_favorite_eggs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_favorite_eggs" ADD CONSTRAINT "user_favorite_eggs_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_showcase_eggs" ADD CONSTRAINT "user_showcase_eggs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_showcase_eggs" ADD CONSTRAINT "user_showcase_eggs_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uidx_user_favorite_eggs_user_egg" ON "user_favorite_eggs" USING btree ("user_id" int8_ops,"egg_id" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_user_favorite_eggs_user_created" ON "user_favorite_eggs" USING btree ("user_id" int8_ops,"created_at" timestamptz_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uidx_user_showcase_eggs_user_egg" ON "user_showcase_eggs" USING btree ("user_id" int8_ops,"egg_id" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_user_showcase_eggs_user_pos" ON "user_showcase_eggs" USING btree ("user_id" int8_ops,"position" int4_ops,"created_at" timestamptz_ops);