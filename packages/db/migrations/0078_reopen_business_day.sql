-- ============================================================================
-- Von Hand sortiert und ergaenzt (ADR 0082): einen Tagesabschluss wieder oeffnen.
--
-- 1. Ein Geschaeftstag darf mehrere Abschluesse tragen, durchnummeriert je Restaurant und Tag. Bestehende Zeilen
--    bekommen die Nummer 1. Der Schutz vor Aendern und Loeschen (0076) bleibt; das Nachtragen der Nummer ist kein
--    UPDATE und loest ihn nicht aus.
-- 2. Das Oeffnen ist eine eigene Zeile, die auf genau einen Abschluss verweist, hoechstens eine je Abschluss. Ein Tag ist
--    zu, solange es einen Abschluss ohne Zeile hier gibt. Vor diesem Umbau abgeschlossene Tage bleiben damit zu.
--
-- Rueckroll: Die vorige Fassung sucht je Tag irgendeinen Abschluss und fuegt nur dann einen an, wenn es keinen gibt.
-- Sie schreibt also nie einen zweiten und bekommt fuer den ersten die Vorgabe 1. Einen wieder geoeffneten Tag liest sie
-- als abgeschlossen: Bis zur Tagesgrenze nimmt er dann nichts an, es geht aber nichts verloren.
--
-- Beide Fremdschluessel sind NOT VALID wie in 0005: "tenants" und "business_day_closings" tragen FORCE RLS, die
-- Pruefung bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabelle ist neu und leer; fuer jede neue Zeile
-- gelten sie voll.
--
-- Jede neue Bestellung liest "business_day_closings". Sperrfrist 500 ms wie in 0058 und 0076: Der Umbau gibt zuerst nach
-- (55P03), ist ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar. Am Ende gilt wieder die Frist des
-- Laeufers.
-- ============================================================================
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
ALTER TABLE "business_day_closings" ADD COLUMN "closing_no" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- rueckroll-ausnahme drop-constraint: Kein ON CONFLICT und kein Fremdschluessel haengt an dieser Regel; die vorige Fassung sieht unter ihrer Sperre erst nach und fuegt nie einen zweiten Abschluss an.
ALTER TABLE "business_day_closings" DROP CONSTRAINT "business_day_closings_tenant_business_date_uq";--> statement-breakpoint
-- rueckroll-ausnahme new-constraint: Weiter gefasst als die entfernte Regel; was die vorige Fassung schreibt, traegt die Vorgabe 1 und bleibt damit je Tag eindeutig wie bisher.
ALTER TABLE "business_day_closings" ADD CONSTRAINT "business_day_closings_tenant_date_no_uq" UNIQUE("tenant_id","business_date","closing_no");--> statement-breakpoint

CREATE TABLE "business_day_reopenings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"closing_id" uuid NOT NULL,
	"reason_code" text NOT NULL,
	"reopened_by" uuid NOT NULL,
	"reopened_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_day_reopenings_tenant_closing_uq" UNIQUE("tenant_id","closing_id"),
	CONSTRAINT "business_day_reopenings_reason_code_ck" CHECK (reason_code ~ '^[a-z][a-z_]{0,39}$')
);
--> statement-breakpoint
ALTER TABLE "business_day_reopenings" ADD CONSTRAINT "business_day_reopenings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "business_day_reopenings" ADD CONSTRAINT "business_day_reopenings_closing_fk" FOREIGN KEY ("tenant_id","closing_id") REFERENCES "public"."business_day_closings"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

ALTER TABLE "business_day_reopenings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "business_day_reopenings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "business_day_reopenings"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

-- Nur anfuegen (Regel 7): der Laufzeitrolle fehlt das Recht zum Aendern und Loeschen, der Eigentuemerin nimmt es der
-- Trigger aus 0076.
GRANT SELECT, INSERT ON "business_day_reopenings" TO "fluvo_app";--> statement-breakpoint
CREATE TRIGGER "business_day_reopenings_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "business_day_reopenings"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint

SET LOCAL lock_timeout TO DEFAULT;
