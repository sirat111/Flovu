ALTER TABLE "event_dispatch" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "event_dispatch" ADD COLUMN "last_error_code" text;--> statement-breakpoint
ALTER TABLE "event_dispatch" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "event_dispatch_pending_idx" ON "event_dispatch" USING btree ("tenant_id") WHERE status = 'pending';--> statement-breakpoint
ALTER TABLE "event_dispatch" ADD CONSTRAINT "event_dispatch_status_ck" CHECK (status in ('pending', 'dispatched', 'failed'));--> statement-breakpoint
ALTER TABLE "event_dispatch" ADD CONSTRAINT "event_dispatch_last_error_code_ck" CHECK (last_error_code ~ '^[A-Za-z0-9_.:-]{1,64}$');--> statement-breakpoint

-- Scan-Weg des Verteilers (ADR 0056): Ohne Tenant-Kontext und mit `app.dispatch_scan = 'on'`
-- sind nur die offenen Outbox-Zeilen aller Tenants lesbar, nichts anderes und nur per SELECT.
-- RLS begrenzt Zeilen, nicht Spalten: Lesbar sind alle Spalten offener Zeilen; die Tabelle
-- traegt keine Personendaten, der Fehlercode ist per CHECK nur ein kurzer Code, und der Verteiler
-- liest im Scan nur `tenant_id`. Ist ein Tenant gesetzt, gilt immer `tenant_id = …`,
-- auch mit eingeschaltetem Scan (wie beim Token-Lookup, Migration 0010). Ohne Tenant und ohne
-- Scan scheitert die Policy weiterhin laut (42704). WITH CHECK bleibt unveraendert, ein Scan
-- kann also nichts schreiben.
ALTER POLICY "tenant_isolation" ON "event_dispatch"
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND current_setting('app.dispatch_scan', true) = 'on'
				THEN false
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint

CREATE POLICY "dispatch_scan" ON "event_dispatch"
	FOR SELECT
	USING (
		nullif(current_setting('app.tenant_id', true), '') IS NULL
		AND current_setting('app.dispatch_scan', true) = 'on'
		AND status = 'pending'
	);
