ALTER TABLE "closures" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "closures" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opening_hours" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "closures" ADD CONSTRAINT "closures_tenant_id_created_by_users_tenant_id_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
-- ============================================================================
-- Von Hand ergaenzt.
--
-- WARUM NOT VALID am Fremdschluessel `(tenant_id, created_by) → users` oben: `users` traegt FORCE ROW LEVEL SECURITY;
-- der Validierungs-Scan liefe ohne gesetztes app.tenant_id und scheiterte an der Policy (wie die Fremdschluessel in
-- 0001–0003). Bestehende Zeilen haben `created_by` null; jeder kuenftige INSERT wird voll geprueft. drizzle-kit
-- verfolgt NOT VALID nicht → kein Drift bei generate.
--
-- Grants (Q47): Die Pflege-Seite des Inhabers schreibt als fluvo_app, und die Grants kommen erst mit dem Befehl.
-- fluvo_app loescht keine Zeile eines Tenants: Fenster eines Wochentags ersetzen und eine Ausnahme entfernen heisst
-- archivieren (`archived_at`). Tag, Zeiten, Daten und Person einer Zeile aendern sich nie; geaendert wird nur
-- `archived_at`. Das Protokoll haelt jede Aenderung fest (`order_events`).
--
-- Sperre: Die Pflegebefehle laufen je Restaurant nacheinander ueber `select … from tenants … for update`. Das braucht
-- UPDATE auf mindestens eine Spalte von `tenants`; heute ist das `GRANT UPDATE ("pickup_time_minutes")` aus Migration
-- 0024. Wer diesen Grant entzieht, muss hier einen anderen Weg geben (Test „lets fluvo_app lock its own tenant row“).
-- ============================================================================

GRANT INSERT ON "opening_hours" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "opening_hours" TO "fluvo_app";--> statement-breakpoint
GRANT INSERT ON "closures" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "closures" TO "fluvo_app";
