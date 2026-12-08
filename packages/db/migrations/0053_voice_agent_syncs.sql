CREATE TABLE "voice_agent_syncs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"voice_agent_id" uuid NOT NULL,
	"provider_flow_id" text NOT NULL,
	"draft_version" integer NOT NULL,
	"template_version" integer NOT NULL,
	"desired_fingerprint" text NOT NULL,
	"synced_fingerprint" text,
	"published_version" integer,
	"published_fingerprint" text,
	"published_template_version" integer,
	"published_frame_fingerprint" text,
	"published_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"change_seq" bigint DEFAULT 0 NOT NULL,
	"changed_at" timestamp with time zone,
	"pending_since" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"next_attempt_at" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"lease_token" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_agent_syncs_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "voice_agent_syncs_tenant_voice_agent_uq" UNIQUE("tenant_id","voice_agent_id"),
	CONSTRAINT "voice_agent_syncs_provider_flow_id_uq" UNIQUE("provider_flow_id"),
	CONSTRAINT "voice_agent_syncs_provider_flow_id_ck" CHECK (provider_flow_id ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "voice_agent_syncs_status_ck" CHECK (status in ('pending', 'synced', 'failed', 'retired')),
	CONSTRAINT "voice_agent_syncs_versions_ck" CHECK (draft_version >= 0 and template_version >= 1 and (published_version is null or published_version >= 0) and (published_template_version is null or published_template_version >= 1)),
	CONSTRAINT "voice_agent_syncs_fingerprints_ck" CHECK (desired_fingerprint ~ '^[0-9a-f]{64}$' and (synced_fingerprint is null or synced_fingerprint ~ '^[0-9a-f]{64}$') and (published_fingerprint is null or published_fingerprint ~ '^[0-9a-f]{64}$') and (published_frame_fingerprint is null or published_frame_fingerprint ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "voice_agent_syncs_published_ck" CHECK ((published_version is null) = (published_fingerprint is null) and (published_version is null) = (published_frame_fingerprint is null) and (published_version is null) = (published_template_version is null) and (published_version is null) = (published_at is null)),
	CONSTRAINT "voice_agent_syncs_counts_ck" CHECK (attempts >= 0 and change_seq >= 0),
	CONSTRAINT "voice_agent_syncs_last_error_code_ck" CHECK (last_error_code in ('unauthorized', 'not_found', 'rate_limited', 'invalid_request', 'server_error', 'timeout', 'network', 'unexpected_response', 'setup_rejected', 'verify_mismatch', 'live_flow_shared')),
	CONSTRAINT "voice_agent_syncs_lease_ck" CHECK ((lease_until is null) = (lease_token is null)),
	CONSTRAINT "voice_agent_syncs_retired_lease_ck" CHECK (status <> 'retired' or lease_token is null)
);
--> statement-breakpoint
ALTER TABLE "voice_agents" ADD COLUMN "role" text DEFAULT 'order' NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD CONSTRAINT "voice_agent_syncs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" ADD CONSTRAINT "voice_agent_syncs_tenant_agent_fk" FOREIGN KEY ("tenant_id","voice_agent_id") REFERENCES "public"."voice_agents"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "voice_agents_tenant_role_active_uq" ON "voice_agents" USING btree ("tenant_id","role") WHERE revoked_at is null;--> statement-breakpoint
ALTER TABLE "voice_agents" ADD CONSTRAINT "voice_agents_role_ck" CHECK (role in ('order'));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Rolle eines Agenten und Abgleich-Stand mit dem Anbieter (ADR 0068).
--
-- "voice_agents.role": wofuer ein Agent da ist, heute nur `order`. Je Restaurant und Rolle ist hoechstens ein Agent
-- aktiv (Teil-Index ueber die nicht widerrufenen); ein widerrufener bleibt als Historie stehen, danach ist ein neuer
-- derselben Rolle erlaubt. Die Laufzeitrolle kann die Rolle beim Anlegen setzen, aber nie aendern: Ihr Recht zum
-- Fortschreiben bleibt auf `revoked_at` beschraenkt (0050). In der Produktion ist noch kein Agent eingetragen; der
-- Standardwert gibt bestehenden Zeilen in Testdatenbanken die Rolle `order`.
--
-- "voice_agent_syncs": eine Zeile je Agent, ohne Personendaten und ohne Text des Anbieters (Fehler nur als bekannter
-- Code). Beide Fremdschluessel sind NOT VALID wie in 0050: "tenants" und "voice_agents" tragen FORCE RLS, die Pruefung
-- bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabelle ist neu und leer; fuer jede neue oder geaenderte
-- Zeile gelten die Fremdschluessel voll. Der zusammengesetzte Fremdschluessel haelt einen Stand beim Agenten desselben
-- Restaurants; ein Ablauf beim Anbieter gehoert genau einem Stand, auch ueber Restaurants hinweg. Was veroeffentlicht
-- ist (Version, Fingerabdruck, Rahmen, Vorlage, Zeitpunkt), steht ganz oder gar nicht; ein widerrufener Stand haelt nie
-- eine Sperre.
--
-- Policies je Befehl (Muster 0050). Einen Lesezugang ueber alle Restaurants fuer den Takt gibt es hier noch nicht; er
-- kommt mit dem Takt.
--  - SELECT: nur der eigene Tenant. Ohne Tenant scheitert die Policy laut (42704).
--  - INSERT: nur im eigenen Tenant.
--  - UPDATE: nur im eigenen Tenant und nie eine Zeile `retired`: Ein Widerruf ist endgueltig, ein spaeteres Schreiben
--    trifft keine Zeile.
--  - Kein DELETE: geloescht wird nie.
--
-- Rechte der Laufzeitrolle: lesen, anlegen und nur die veraenderlichen Spalten fortschreiben; Restaurant, Agent und
-- Ablauf beim Anbieter bleiben, wie sie angelegt wurden. Die Sicherungsrolle liest ueber "pg_read_all_data".
-- ============================================================================
ALTER TABLE "voice_agent_syncs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "voice_agent_syncs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "voice_agent_syncs" FOR SELECT
	USING (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "voice_agent_syncs" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_update" ON "voice_agent_syncs" FOR UPDATE
	USING (tenant_id = current_setting('app.tenant_id')::uuid AND status <> 'retired')
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "voice_agent_syncs" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE (
	"draft_version", "template_version", "desired_fingerprint", "synced_fingerprint", "published_version",
	"published_fingerprint", "published_template_version", "published_frame_fingerprint", "published_at", "status",
	"change_seq", "changed_at", "pending_since", "checked_at", "synced_at", "attempts", "last_error_code",
	"next_attempt_at", "lease_until", "lease_token", "updated_at"
) ON "voice_agent_syncs" TO "fluvo_app";
