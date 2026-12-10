CREATE TABLE "order_quotes" (
	"tenant_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"conversation_ref" uuid NOT NULL,
	"draft" jsonb NOT NULL,
	"total_cents" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "order_quotes_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "order_quotes_total_ck" CHECK (total_cents >= 0),
	CONSTRAINT "order_quotes_expiry_ck" CHECK (expires_at > created_at),
	CONSTRAINT "order_quotes_validity_ck" CHECK (expires_at <= created_at + interval '10 minutes'),
	CONSTRAINT "order_quotes_superseded_ck" CHECK (superseded_at is null or superseded_at >= created_at),
	CONSTRAINT "order_quotes_draft_ck" CHECK (jsonb_typeof(draft) = 'object')
);
--> statement-breakpoint
ALTER TABLE "order_quotes" ADD CONSTRAINT "order_quotes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "order_quotes_tenant_conversation_idx" ON "order_quotes" USING btree ("tenant_id","conversation_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "order_quotes_tenant_conversation_valid_uq" ON "order_quotes" USING btree ("tenant_id","conversation_ref") WHERE superseded_at is null;--> statement-breakpoint
CREATE INDEX "order_quotes_tenant_expires_idx" ON "order_quotes" USING btree ("tenant_id","expires_at");--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0070): Angebot mit Nummer.
--
-- Der Fremdschluessel auf "tenants" ist NOT VALID wie in 0047 und 0050: "tenants" traegt FORCE RLS, die Pruefung
-- bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabelle ist neu und leer; fuer jede neue Zeile gilt er
-- voll.
--
-- "order_quotes" ist eine kurzlebige Kopie der Klasse a (ADR 0016): Der Entwurf traegt Name, Adresse und Rufnummer.
-- Mandantentrennung wie bei jeder Tenant-Tabelle: RLS mit FORCE, Policies auf `app.tenant_id`; ohne Tenant scheitert
-- die Abfrage laut (42704). Die Nummer ist je Restaurant eindeutig (Primaerschluessel mit `tenant_id`), je Gespraech
-- gilt hoechstens ein Angebot (eindeutiger Teilindex ueber die gueltigen), keines lebt laenger als zehn Minuten, und
-- der Entwurf ist ein JSON-Objekt.
--
-- Eigene Policies je Befehl wie in 0050: Ungueltig gemacht bleibt ungueltig. WITH CHECK der UPDATE-Policy verlangt
-- `superseded_at is not null`, ein Zuruecksetzen scheitert (42501). USING bleibt ohne Zustandsbedingung, damit ein
-- abgeloestes Angebot lesbar bleibt (die Anlage antwortet darauf `quote_superseded`). PostgreSQL verknuepft permissive
-- Policies desselben Befehls mit OR; eine Policy fuer alle Befehle hebelte die Bedingung aus.
-- Die Policy verhindert nur das Zuruecksetzen per UPDATE: Loeschen und neu Einfuegen bleibt der Laufzeitrolle moeglich,
-- weil sie DELETE braucht.
--
-- Rechte der Laufzeitrolle: lesen, anlegen, ungueltig machen (nur `superseded_at`) und loeschen. Entwurf, Summe,
-- Gespraech und Fristen bleiben, wie das Angebot gerechnet wurde. DELETE fuer das Verwerfen am Gespraechsende und den
-- Aufraeum-Takt nach Ablauf, ohne Loeschregister (ADR 0070, Abschnitt „Loeschweg“, Weg a). Die Sicherungsrolle liest
-- ueber "pg_read_all_data" und braucht kein eigenes Recht.
-- ============================================================================
ALTER TABLE "order_quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_quotes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "order_quotes" FOR SELECT
	USING (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "order_quotes" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_update" ON "order_quotes" FOR UPDATE
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid AND superseded_at IS NOT NULL);--> statement-breakpoint
CREATE POLICY "tenant_isolation_delete" ON "order_quotes" FOR DELETE
	USING (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "order_quotes" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("superseded_at") ON "order_quotes" TO "fluvo_app";
