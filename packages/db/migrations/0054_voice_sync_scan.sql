ALTER TABLE "voice_agent_syncs" DROP CONSTRAINT "voice_agent_syncs_counts_ck";--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" DROP CONSTRAINT "voice_agent_syncs_last_error_code_ck";--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD COLUMN "reported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD COLUMN "hold_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD CONSTRAINT "voice_agent_syncs_counts_ck" CHECK (attempts >= 0 and change_seq >= 0 and hold_count >= 0);--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD CONSTRAINT "voice_agent_syncs_last_error_code_ck" CHECK (last_error_code in ('unauthorized', 'not_found', 'rate_limited', 'invalid_request', 'server_error', 'timeout', 'network', 'unexpected_response', 'setup_rejected', 'verify_mismatch', 'live_flow_shared', 'spec_invalid', 'no_agent', 'not_managed'));

-- ============================================================================
-- Von Hand ergaenzt: Rundblick des Abgleich-Takts der Telefon-KI (ADR 0068 Punkt 5).
--
-- "reported_at": wann ein aufgegebener Abgleich (`failed`) zuletzt gemeldet wurde. Die Erinnerung kommt danach
-- hoechstens einmal am Tag. "hold_count": wie oft Laeufe, die nichts buchen konnten, den Stand zuletzt in Folge
-- zurueckgehalten haben. Die Laufzeitrolle darf beide Spalten fortschreiben. Neue Fehlercodes ohne den Anbieter:
-- `spec_invalid`, `no_agent`, `not_managed`.
--
-- Lesefreigabe nach dem Muster des Verteilers (Migration 0035), ohne Rolle mit erhoehten Rechten: Ohne Tenant-Kontext
-- und mit transaktionslokal gesetztem `app.voice_sync_scan = 'on'` sind die Abgleich-Staende aller Restaurants lesbar,
-- nie ein `retired`, und nur per SELECT. RLS begrenzt Zeilen, nicht Spalten: Die Tabelle traegt keine Personendaten,
-- Fehler stehen nur als bekannter Code, und der Takt liest im Rundblick nur `tenant_id`. Die eigentliche Arbeit laeuft
-- danach je Restaurant unter `withTenant`. Ist ein Tenant gesetzt, gilt immer `tenant_id = …`, auch mit eingeschaltetem
-- Schalter; ein leerer `app.tenant_id` zaehlt als nicht gesetzt. Ohne Tenant und ohne Schalter scheitert die Policy
-- weiterhin laut: 42704, wenn `app.tenant_id` in der Sitzung nie gesetzt war, 22P02 auf einer Pool-Verbindung, auf der
-- es nach einer frueheren Transaktion leer zurueckblieb. Anlegen und Aendern bleiben unveraendert an den Tenant gebunden,
-- im Rundblick laesst sich also nichts schreiben. Andere Tabellen oeffnet der Schalter nicht.
-- ============================================================================
ALTER POLICY "tenant_isolation_select" ON "voice_agent_syncs"
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND current_setting('app.voice_sync_scan', true) = 'on'
				THEN false
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint

CREATE POLICY "voice_sync_scan" ON "voice_agent_syncs"
	FOR SELECT
	USING (
		nullif(current_setting('app.tenant_id', true), '') IS NULL
		AND current_setting('app.voice_sync_scan', true) = 'on'
		AND status <> 'retired'
	);--> statement-breakpoint

GRANT UPDATE ("reported_at", "hold_count") ON "voice_agent_syncs" TO "fluvo_app";
