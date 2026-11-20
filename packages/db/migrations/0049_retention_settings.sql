ALTER TABLE "tenants" ADD COLUMN "customer_entry_retention_months" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "order_customer_data_retention_months" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_customer_entry_retention_ck" CHECK (customer_entry_retention_months between 1 and 24);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_order_customer_data_retention_ck" CHECK (order_customer_data_retention_months between 1 and 24);--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0066 Abschnitt 6): Loeschfristen und Rundblick der Durchsicht.
--
-- Die beiden Fristen stellt nur der Inhaber um und schreibt dabei als fluvo_app: nur diese zwei Spalten von `tenants`;
-- die Policy der Tabelle haelt die Aenderung beim eigenen Restaurant. Jede Aenderung steht als
-- `tenant.retention_changed` im Protokoll.
--
-- Rundblick der taeglichen Durchsicht, nach dem Muster des Verteilers (Migration 0035), ohne Rolle mit erhoehten
-- Rechten: Ohne Tenant-Kontext und mit transaktionslokal gesetztem `app.retention_scan = 'on'` sind die Zeilen von
-- `tenants` lesbar, nur per SELECT. RLS begrenzt Zeilen, nicht Spalten: Lesbar waeren auch Name, Zeitzone, Adresse und
-- Telefon der Restaurants (Stammdaten, keine Kundendaten); die Durchsicht liest im Rundblick nur `id`. Die eigentliche
-- Arbeit laeuft danach je Restaurant unter `withTenant`. Ist ein Tenant gesetzt, gilt immer `id = …`, auch mit
-- eingeschaltetem Schalter. Ohne Tenant und ohne Schalter scheitert die Policy weiterhin laut. WITH CHECK bleibt
-- unveraendert, im Rundblick laesst sich also nichts schreiben. Andere Tabellen oeffnet der Schalter nicht.
-- ============================================================================
GRANT UPDATE ("customer_entry_retention_months", "order_customer_data_retention_months") ON "tenants" TO "fluvo_app";--> statement-breakpoint

ALTER POLICY "tenant_isolation" ON "tenants"
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND current_setting('app.retention_scan', true) = 'on'
				THEN false
			ELSE id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint

CREATE POLICY "retention_scan" ON "tenants"
	FOR SELECT
	USING (
		nullif(current_setting('app.tenant_id', true), '') IS NULL
		AND current_setting('app.retention_scan', true) = 'on'
	);
