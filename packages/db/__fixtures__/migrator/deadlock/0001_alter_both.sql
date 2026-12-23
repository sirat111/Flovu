ALTER TABLE "migrator_fixture_deadlock"."first" ADD COLUMN "added" integer;--> statement-breakpoint
LOCK TABLE "migrator_fixture_deadlock"."gate" IN ACCESS SHARE MODE;--> statement-breakpoint
ALTER TABLE "migrator_fixture_deadlock"."second" ADD COLUMN "added" integer;
