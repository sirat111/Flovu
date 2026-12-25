CREATE TABLE "voice_agent_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"voice_agent_sync_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"template_version" integer NOT NULL,
	"frame_fingerprint" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_agent_publications_tenant_sync_version_uq" UNIQUE("tenant_id","voice_agent_sync_id","version"),
	CONSTRAINT "voice_agent_publications_versions_ck" CHECK (version >= 0 and template_version >= 1),
	CONSTRAINT "voice_agent_publications_fingerprints_ck" CHECK (fingerprint ~ '^[0-9a-f]{64}$' and frame_fingerprint ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "voice_agent_publications" ADD CONSTRAINT "voice_agent_publications_tenant_sync_fk" FOREIGN KEY ("tenant_id","voice_agent_sync_id") REFERENCES "public"."voice_agent_syncs"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "voice_agent_publications" ADD CONSTRAINT "voice_agent_publications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: die veroeffentlichten Fassungen eines Agenten beim Telefon-Anbieter (ADR 0068).
--
-- "voice_agent_publications": je Abgleich-Stand und veroeffentlichter Version eine Zeile, damit ein Befehl die vorige
-- Fassung wiederherstellen kann. Ohne Personendaten: nur Versionsnummern, Fingerabdruecke und Zeiten, und nur vom
-- Bestell-Agenten (der Fingerabdruck des Notfall-Agenten entsteht aus einer Rufnummer; der Server schreibt ihn hier nie
-- hin). Beide
-- Fremdschluessel sind NOT VALID wie in 0053: "tenants" und "voice_agent_syncs" tragen FORCE RLS, die Pruefung
-- bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabelle ist neu und leer; fuer jede neue oder geaenderte
-- Zeile gelten sie voll. Der zusammengesetzte haelt eine Fassung beim Stand desselben Restaurants. Schon frueher
-- Veroeffentlichtes wird hier nicht uebernommen (der Umbau laeuft ohne Tenant): Der Server traegt die gebuchte Fassung
-- nach, bevor er die naechste bucht oder eine zuruecknimmt.
--
-- Policies je Befehl (Muster 0053), jede nur fuer den eigenen Tenant; ohne Tenant scheitern sie laut (42704). Kein
-- DELETE: geloescht wird nie. Die Laufzeitrolle liest, legt an und aendert nur, ob eine Fassung zurueckgenommen ist.
-- Die Sicherungsrolle liest ueber "pg_read_all_data".
-- ============================================================================
ALTER TABLE "voice_agent_publications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "voice_agent_publications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "voice_agent_publications" FOR SELECT
	USING (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "voice_agent_publications" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_update" ON "voice_agent_publications" FOR UPDATE
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "voice_agent_publications" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("withdrawn_at") ON "voice_agent_publications" TO "fluvo_app";
