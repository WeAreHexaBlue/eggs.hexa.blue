CREATE TABLE "seasonal_event" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"emoji" varchar(32) NOT NULL,
	"accent_color" varchar(7) DEFAULT '#f59e0b' NOT NULL,
	"tag" varchar(24) NOT NULL,
	"description" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seasonal_event_key_key" UNIQUE("key"),
	CONSTRAINT "chk_seasonal_event_window" CHECK ("seasonal_event"."ends_at" > "seasonal_event"."starts_at")
);
--> statement-breakpoint
CREATE INDEX "idx_seasonal_event_window" ON "seasonal_event" USING btree ("starts_at" timestamptz_ops,"ends_at" timestamptz_ops);--> statement-breakpoint
CREATE INDEX "idx_seasonal_event_tag" ON "seasonal_event" USING btree ("tag" text_ops);