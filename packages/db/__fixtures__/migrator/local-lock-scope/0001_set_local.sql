SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
INSERT INTO "migrator_fixture_local_lock_scope"."seen" VALUES ('inside', current_setting('lock_timeout'));
