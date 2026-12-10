INSERT INTO "migrator_fixture_local_lock_scope"."seen" VALUES ('next_migration', current_setting('lock_timeout'));--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;--> statement-breakpoint
INSERT INTO "migrator_fixture_local_lock_scope"."seen" VALUES ('after_default', current_setting('lock_timeout'));
