ALTER TABLE "battle" ADD COLUMN "showdown_date" varchar(10);--> statement-breakpoint
CREATE UNIQUE INDEX "uidx_battle_showdown_date" ON "battle" USING btree ("showdown_date");