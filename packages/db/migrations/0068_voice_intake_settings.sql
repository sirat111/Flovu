-- Schalter der KI-Annahme je Restaurant (FA-13).
--
-- Der Fremdschluessel auf "tenants" nimmt SHARE ROW EXCLUSIVE auf `tenants`. Eine Verklemmung mit laufenden Bestellungen
-- loeste PostgreSQL erst nach `deadlock_timeout` (1 s) auf; darum gilt fuer diesen Umbau eine Sperrfrist von 500 ms wie
-- in 0058: Der Umbau gibt zuerst nach (55P03), ist ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar. Am
-- Ende dieser Datei gilt wieder die Frist des Laeufers.
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
CREATE TABLE "voice_intake_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (FA-13).
--
-- "voice_intake_settings": ob die Telefon-KI des Restaurants Anrufe annehmen darf, eine Zeile je Restaurant, nur der
-- Schalter und wann er zuletzt geschrieben wurde; keine Personendaten. Fehlt die Zeile, gilt „aus": Bestehende
-- Restaurants bekommen bewusst keine Zeile, die KI bleibt aus, bis jemand sie einschaltet. Wer wann geschaltet hat,
-- steht im Ereignisprotokoll (`voice_intake.switched`), nicht hier.
--
-- Der Fremdschluessel auf "tenants" ist NOT VALID wie in 0050 und 0062: "tenants" traegt FORCE RLS; die Tabelle ist neu
-- und leer, fuer jede neue oder geaenderte Zeile gilt er voll.
--
-- Mandantentrennung wie bei jeder Tenant-Tabelle: RLS mit FORCE, Policies je Befehl auf `app.tenant_id`; ohne Tenant
-- scheitert die Abfrage laut (42704). Die Laufzeitrolle liest, legt an und schreibt nur Schalter und Zeit fort; das
-- Restaurant einer Zeile bleibt. Kein DELETE: geloescht wird nie. Die Sicherungsrolle liest ueber "pg_read_all_data".
-- ============================================================================
ALTER TABLE "voice_intake_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "voice_intake_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "voice_intake_settings" FOR SELECT
	USING (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "voice_intake_settings" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_update" ON "voice_intake_settings" FOR UPDATE
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "voice_intake_settings" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("enabled", "updated_at") ON "voice_intake_settings" TO "fluvo_app";--> statement-breakpoint
ALTER TABLE "voice_intake_settings" ADD CONSTRAINT "voice_intake_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
-- Die Sperrfrist dieses Umbaus endet hier; die folgenden Migrationen desselben Laufs warten wieder so lange wie der
-- Laeufer (siehe Kopf).
SET LOCAL lock_timeout TO DEFAULT;
