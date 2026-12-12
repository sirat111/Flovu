-- Reihenfolge der Sperren: `voice_calls` → `voice_call_audits` (neu) → `voice_agents` → `voice_agent_syncs` →
-- `tenants`. `voice_calls` steht wie in 0058 vorn (Kette `voice_calls` → `order_quotes` → `orders` → `tenants`: Jeder
-- Sprachweg sperrt zuerst die Zeile seines Anrufs); der Teilindex nimmt dort SHARE. `voice_agents` vor
-- `voice_agent_syncs` wie die Laufzeit, die sie in dieser Reihenfolge liest (Abgleich, Drift-Abgleich). Der
-- Fremdschluessel von `voice_call_audits` auf `tenants` nimmt SHARE ROW EXCLUSIVE auf `tenants` und steht deshalb am
-- Ende. Eine Verklemmung loest PostgreSQL erst nach `deadlock_timeout` (1 s) auf; darum gilt fuer diesen Umbau eine
-- Sperrfrist von 500 ms wie in 0058: Der Umbau gibt zuerst nach (55P03), ist ganz zurueckgerollt, und der Laeufer
-- meldet ihn als wiederholbar. `SET LOCAL` wirkt, weil der Laeufer alle offenen Migrationen in einer Transaktion
-- anwendet; am Ende dieser Datei setzt `SET LOCAL lock_timeout TO DEFAULT` die Frist auf den Wert des Laeufers zurueck
-- (`FLOVU_MIGRATE_LOCK_TIMEOUT_MS`, ADR 0064). Beides belegt packages/db/test/migrate-database.db.test.ts.
--
-- "voice_calls_tenant_open_idx": Der Abgleich der Anrufe sucht je Restaurant die Anrufe ohne Ende nach Beginn (ohne
-- Beginn: Anlage); der Teilindex umfasst nur offene Anrufe und bleibt klein. Ohne CONCURRENTLY (Transaktion des
-- Laeufers); die Tabelle ist im Piloten klein.
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
CREATE INDEX "voice_calls_tenant_open_idx" ON "voice_calls" USING btree ("tenant_id",(coalesce("started_at", "created_at"))) WHERE "voice_calls"."ended_at" is null;--> statement-breakpoint
CREATE TABLE "voice_call_audits" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"checked_until" timestamp with time zone,
	"due_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Nachkontrolle der Telefon-KI ([FEST 21], ADR 0068).
--
-- "voice_call_audits": Stand des Abgleichs der Anrufe mit der Anrufliste des Anbieters, eine Zeile je Restaurant, nur
-- Zeiten: bis wann geprueft ist, wann es wieder faellig ist, seit wann der Abgleich laeuft (`created_at`, Ausgangspunkt
-- fuer Rueckstand und Luecke, solange nichts geprueft ist) und wann zuletzt gelaufen. Keine Rufnummer, kein Transkript,
-- keine Anruf-ID (Regel 8). Der Fremdschluessel auf "tenants" ist NOT VALID wie in 0050: "tenants" traegt FORCE RLS;
-- die Tabelle ist neu und leer, fuer jede neue oder geaenderte Zeile gilt er voll.
--
-- Policies je Befehl (Muster 0050): SELECT nur der eigene Tenant, ausser im Rundblick (unten); INSERT und UPDATE nur im
-- eigenen Tenant. Kein DELETE: geloescht wird nie. Die Laufzeitrolle liest, legt an und schreibt die Zeiten ausser
-- `created_at` fort; das Restaurant einer Zeile bleibt. Die Sicherungsrolle liest ueber "pg_read_all_data".
--
-- Rundblick des Takts nach dem Muster von 0054: Mit transaktionslokal gesetztem `app.voice_call_audit_scan = 'on'` und
-- ohne Tenant sind die Staende aller Restaurants und deren Agenten in "voice_agents" lesbar, nur per SELECT. RLS
-- begrenzt Zeilen, nicht Spalten: Beide Tabellen tragen keine Personendaten (Zeiten, Kennungen des Anbieters), und der
-- Rundblick liest nur `tenant_id`, Widerrufszeit und Faelligkeit. Der Abgleich selbst laeuft danach je Restaurant unter
-- `withTenant`. Ist ein Tenant gesetzt, gilt immer `tenant_id = ...`, auch mit eingeschaltetem Schalter; ein leerer
-- `app.tenant_id` zaehlt als nicht gesetzt. Ohne Tenant und ohne Schalter scheitern die Policies weiter laut.
--
-- Die Freigabe steht als eigene permissive Policy `voice_call_audit_scan`; die Tenant-Policy daneben liefert im
-- Rundblick `false`, statt `current_setting('app.tenant_id')` ohne Tenant auszuwerten. PostgreSQL verknuepft permissive
-- Policies mit OR und sagt nicht zu, in welcher Reihenfolge es sie auswertet: Eine Tenant-Policy ohne diesen Zweig
-- wuerfe im Rundblick 42704, auch wenn die Freigabe daneben `true` ergaebe. In "voice_agents" stehen der Rundblick und
-- der Lookup-Zweig (0050) im selben CASE, der Rundblick zuerst: Sind beide Schalter ohne Tenant gesetzt, gewinnt der
-- Rundblick, und die Freigabe-Policy gibt alle Zeilen frei, nicht nur die des gesuchten Agenten. Den Lookup-Zweig
-- selbst aendert das nicht. Andere Tabellen oeffnet der Schalter nicht.
--
-- "voice_agent_syncs" bekommt die Zeiten des taeglichen Drift-Abgleichs: `live_checked_at` (wann die veroeffentlichte
-- Einrichtung zuletzt beim Anbieter gegen den Soll-Stand geprueft oder die Pruefung des Tages abgeschlossen wurde),
-- `live_retry_at` (nach einem Fehler, den Warten behebt, nicht vor dieser Zeit wieder dran) und `live_pending_since`
-- (seit wann der Abgleich beim Pruefen ein unveroeffentlichtes Soll fand). Der Rundblick des Abgleich-Takts
-- (`app.voice_sync_scan`, 0054) liest sie mit; die Laufzeitrolle darf sie fortschreiben.
-- ============================================================================
ALTER TABLE "voice_call_audits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "voice_call_audits" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "voice_call_audits" FOR SELECT
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND current_setting('app.voice_call_audit_scan', true) = 'on'
				THEN false
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint
CREATE POLICY "voice_call_audit_scan" ON "voice_call_audits" FOR SELECT
	USING (
		nullif(current_setting('app.tenant_id', true), '') IS NULL
		AND current_setting('app.voice_call_audit_scan', true) = 'on'
	);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "voice_call_audits" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_update" ON "voice_call_audits" FOR UPDATE
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "voice_call_audits" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("checked_until", "due_at", "updated_at") ON "voice_call_audits" TO "fluvo_app";--> statement-breakpoint

ALTER POLICY "tenant_isolation_select" ON "voice_agents"
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND current_setting('app.voice_call_audit_scan', true) = 'on'
				THEN false
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND nullif(current_setting('app.voice_agent_lookup', true), '') IS NOT NULL
				THEN provider_agent_id = current_setting('app.voice_agent_lookup', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint
CREATE POLICY "voice_call_audit_scan" ON "voice_agents" FOR SELECT
	USING (
		nullif(current_setting('app.tenant_id', true), '') IS NULL
		AND current_setting('app.voice_call_audit_scan', true) = 'on'
	);--> statement-breakpoint

ALTER TABLE "voice_agent_syncs" ADD COLUMN "live_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD COLUMN "live_retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD COLUMN "live_pending_since" timestamp with time zone;--> statement-breakpoint
GRANT UPDATE ("live_checked_at", "live_retry_at", "live_pending_since") ON "voice_agent_syncs" TO "fluvo_app";--> statement-breakpoint
ALTER TABLE "voice_call_audits" ADD CONSTRAINT "voice_call_audits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
-- Die Sperrfrist dieses Umbaus endet hier; die folgenden Migrationen desselben Laufs warten wieder so lange wie der
-- Laeufer (siehe Kopf).
SET LOCAL lock_timeout TO DEFAULT;
