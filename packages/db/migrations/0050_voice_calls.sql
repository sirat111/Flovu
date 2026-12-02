CREATE TABLE "voice_agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_agent_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "voice_agents_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "voice_agents_provider_agent_uq" UNIQUE("provider","provider_agent_id"),
	CONSTRAINT "voice_agents_provider_ck" CHECK (provider in ('retell')),
	CONSTRAINT "voice_agents_provider_agent_id_ck" CHECK (provider_agent_id ~ '^[A-Za-z0-9_-]{1,128}$')
);
--> statement-breakpoint
CREATE TABLE "voice_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_call_id" text NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"duration_seconds" integer,
	"outcome" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_calls_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "voice_calls_provider_call_uq" UNIQUE("provider","provider_call_id"),
	CONSTRAINT "voice_calls_provider_ck" CHECK (provider in ('retell')),
	CONSTRAINT "voice_calls_provider_call_id_ck" CHECK (provider_call_id ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "voice_calls_duration_ck" CHECK (duration_seconds is null or duration_seconds >= 0),
	CONSTRAINT "voice_calls_outcome_ck" CHECK (outcome is null or outcome in ('ordered', 'escalated', 'no_order'))
);
--> statement-breakpoint
ALTER TABLE "voice_agents" ADD CONSTRAINT "voice_agents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Telefon-KI, Zuordnung der Agenten und Anrufe.
--
-- Beide Fremdschluessel auf "tenants" sind NOT VALID wie in 0047: "tenants" traegt FORCE RLS, die Pruefung
-- bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabellen sind neu und leer; fuer jede neue oder
-- geaenderte Zeile gelten die Fremdschluessel voll.
--
-- "voice_agents": Ein eingehender Anruf nennt nur die Agent-ID des Anbieters; das Restaurant wird erst ueber sie
-- abgeleitet, ohne Rolle mit erhoehten Rechten. Lookup-Modus nach dem Muster von 0010: Ist KEIN Tenant gesetzt und
-- "app.voice_agent_lookup" transaktionslokal gesetzt, ist genau die Zeile mit dieser Agent-ID lesbar. Ist ein Tenant
-- gesetzt, gilt immer "tenant_id = ...", auch mit gesetztem Lookup-Wert. Ohne beides scheitert die Policy laut (42704).
-- Der Lookup-Zweig steht nur in der Policy fuer SELECT; Anlegen und Widerrufen haben je eine eigene Policy allein ueber
-- den Tenant und scheitern im Lookup-Modus laut (42704). Eigene Policies je Befehl statt einer fuer SELECT neben einer
-- fuer alles: PostgreSQL verknuepft permissive Policies desselben Befehls mit OR ohne feste Reihenfolge, der
-- Tenant-Zweig wuerfe dann 42704, obwohl der Lookup traefe (Muster 0008). Keine Policy fuer DELETE: geloescht wird
-- nie. Ein Widerruf ist endgueltig: USING der UPDATE-Policy sieht nur nicht widerrufene Agenten, ein zweiter Widerruf
-- trifft also keine Zeile und behaelt den ersten Zeitpunkt; WITH CHECK verlangt `revoked_at is not null`, ein
-- Zuruecksetzen scheitert (42501). Die Agent-ID ist ueber alle Restaurants eindeutig, auch widerrufen.
--
-- "voice_calls": ein Anruf je Zeile, ohne Rufnummer und ohne Transkript (Regel 8), nur Tenant-Isolation. Die Anruf-ID
-- ist ueber alle Restaurants eindeutig; ein Ereignis zu einer fremden Anruf-ID findet so keine eigene Zeile und kann
-- die fremde nicht uebernehmen.
--
-- Rechte der Laufzeitrolle: Agenten lesen, anlegen und nur widerrufen; Anrufe lesen, anlegen und nur Zeiten, Dauer
-- und Ergebnis fortschreiben. Kein DELETE. Die Sicherungsrolle liest ueber "pg_read_all_data" und braucht kein eigenes
-- Recht.
-- ============================================================================
ALTER TABLE "voice_agents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "voice_agents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "voice_agents" FOR SELECT
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND nullif(current_setting('app.voice_agent_lookup', true), '') IS NOT NULL
				THEN provider_agent_id = current_setting('app.voice_agent_lookup', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "voice_agents" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_update" ON "voice_agents" FOR UPDATE
	USING (tenant_id = current_setting('app.tenant_id')::uuid AND revoked_at IS NULL)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid AND revoked_at IS NOT NULL);--> statement-breakpoint
GRANT SELECT, INSERT ON "voice_agents" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("revoked_at") ON "voice_agents" TO "fluvo_app";--> statement-breakpoint
ALTER TABLE "voice_calls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "voice_calls" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "voice_calls"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "voice_calls" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("started_at", "ended_at", "duration_seconds", "outcome") ON "voice_calls" TO "fluvo_app";
