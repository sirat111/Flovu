CREATE TABLE "streets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"street" text NOT NULL,
	"city" text,
	"district" text,
	"postal_code" text NOT NULL,
	"street_norm" text NOT NULL,
	"city_norm" text NOT NULL,
	"district_norm" text NOT NULL,
	"postal_code_norm" text NOT NULL,
	"source" text DEFAULT 'openstreetmap' NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "streets_dedupe_uq" ON "streets" USING btree ("postal_code_norm","street_norm","city_norm","district_norm");--> statement-breakpoint
CREATE INDEX "streets_postal_prefix_idx" ON "streets" USING btree ("postal_code_norm","street_norm" text_pattern_ops);--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (AP-034, ADR 0029): Row-Level-Security, Policies und exakte Rechte in
-- DERSELBEN Migration wie die Tabelle.
-- `streets` traegt bewusst keine tenant_id (dokumentierte Ausnahme von Regel 6 nach Vorbild
-- `tenants`): reine OSM-Nachschlagedaten ohne Personenbezug, fuer alle Tenants gleich. Die
-- Mandantentrennung beim Lesen leistet der Join auf `delivery_zone_areas` (dort RLS) innerhalb
-- `withTenant`. RLS bleibt trotzdem ENABLE+FORCE: ohne Policy kaeme niemand an die Zeilen, und
-- jedes Schreibrecht muss hier ausdruecklich stehen.
-- ============================================================================

ALTER TABLE "streets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "streets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Lesen fuer alle Rollen mit SELECT-Recht: die Daten sind oeffentlich und tenant-neutral.
CREATE POLICY "streets_read" ON "streets" FOR SELECT
	USING (true);--> statement-breakpoint
-- Schreiben nur fuer den Importer = die Rolle, die DIESE Migration ausgefuehrt hat (Eigentuemer).
-- Achtung: CURRENT_USER wird beim Anlegen der Policy aufgeloest und FEST an diese eine Rolle
-- gebunden, nicht bei jeder Abfrage neu bestimmt. Laeuft der Import spaeter unter einem anderen
-- Rollennamen (anderer Migrator, eigene Importer-Rolle), muss die Policy per NEUER Migration
-- angepasst werden. Wegen FORCE braucht auch der Eigentuemer diese Policy; der Import fuegt nur an
-- (ON CONFLICT DO NOTHING), fuer UPDATE/DELETE gibt es bewusst keine Policy.
CREATE POLICY "streets_import" ON "streets" FOR INSERT TO CURRENT_USER
	WITH CHECK (true);--> statement-breakpoint

-- Exakte Rechte der Laufzeitrolle: nur lesen.
GRANT SELECT ON "streets" TO "fluvo_app";
