CREATE TABLE "site_hosts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"host" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_hosts_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "site_hosts_host_uq" UNIQUE("host"),
	CONSTRAINT "site_hosts_host_length_ck" CHECK (char_length(host) between 1 and 253),
	CONSTRAINT "site_hosts_host_chars_ck" CHECK (host ~ '^[a-z0-9.-]+$'),
	CONSTRAINT "site_hosts_host_labels_ck" CHECK (host ~ '[.]' and host !~ '^[.]|[.][.]|[.]$' and host !~ '[^.]{64}'),
	CONSTRAINT "site_hosts_host_hyphen_ck" CHECK (host !~ '^-|[.]-|-[.]|-$'),
	CONSTRAINT "site_hosts_host_last_label_ck" CHECK (host !~ '[.][0-9]+$')
);
--> statement-breakpoint
ALTER TABLE "site_hosts" ADD CONSTRAINT "site_hosts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Rechnername eines Auftritts → Restaurant (ADR 0078 Punkt 2).
--
-- Der Fremdschluessel auf "tenants" ist NOT VALID wie in 0050: "tenants" traegt FORCE RLS, die Pruefung bestehender
-- Zeilen liefe ohne Tenant an der Policy auf. Die Tabelle ist neu und leer; fuer jede neue Zeile gilt er voll.
--
-- Die Website leitet das Restaurant aus dem aufgerufenen Rechnernamen ab, bevor ein Tenant gesetzt ist, ohne Rolle mit
-- erhoehten Rechten. Lookup-Modus nach dem Muster von 0050, gehaertet wie 0010: Ist KEIN Tenant gesetzt und
-- "app.site_host_lookup" transaktionslokal gesetzt, ist genau die Zeile mit diesem Namen lesbar. Ist ein Tenant gesetzt,
-- gilt immer "tenant_id = ...", auch mit gesetztem Lookup-Wert. Ohne beides scheitert die Policy laut (42704).
--
-- Eintragen duerfen nur Migration und Seed, als Eigentuemerin unter dem Tenant der Zeile: Die einzige Schreib-Policy ist
-- die fuer INSERT, allein ueber den Tenant; im Lookup-Modus scheitert sie laut (42704). Keine Policy fuer UPDATE und
-- DELETE, also aendert und loescht auch die Eigentuemerin unter FORCE keine Zeile. Die Laufzeitrolle bekommt nur
-- SELECT: Koennte ein Restaurant einen Namen eintragen, finge es die Besucher eines fremden Auftritts ab.
--
-- Der Name ist ueber alle Restaurants eindeutig und steht nur in vereinheitlichter Form in der Tabelle (Kleinschreibung,
-- daher auch eindeutig ohne Ruecksicht auf Gross-/Kleinschreibung). Die CHECKs sind dieselbe Regel wie
-- `SiteHostSchema` in `@fluvo/schemas`; beide aendern sich nur zusammen. Die Sicherungsrolle liest ueber
-- "pg_read_all_data" und braucht kein eigenes Recht.
-- ============================================================================
ALTER TABLE "site_hosts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_hosts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "site_hosts" FOR SELECT
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND nullif(current_setting('app.site_host_lookup', true), '') IS NOT NULL
				THEN host = current_setting('app.site_host_lookup', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "site_hosts" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT ON "site_hosts" TO "fluvo_app";