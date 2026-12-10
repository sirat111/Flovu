SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
ALTER TABLE "migrator_fixture_local_lock"."target" ADD COLUMN "added" integer;
