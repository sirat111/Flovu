CREATE TABLE "auth_attempts" (
	"tenant_id" uuid NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_attempts_pk" PRIMARY KEY("tenant_id","subject_kind","subject_id"),
	CONSTRAINT "auth_attempts_subject_kind_ck" CHECK (subject_kind in ('device', 'user')),
	CONSTRAINT "auth_attempts_failed_count_ck" CHECK (failed_count >= 0)
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "auth_sessions_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "auth_sessions_token_hash_uq" UNIQUE("token_hash"),
	CONSTRAINT "auth_sessions_end_reason_ck" CHECK (end_reason in ('replaced', 'signed_out', 'expired')),
	CONSTRAINT "auth_sessions_expires_after_created_ck" CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"token_hash" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devices_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "devices_token_hash_uq" UNIQUE("token_hash"),
	CONSTRAINT "devices_kind_ck" CHECK (kind in ('annahme_tablet', 'owner_phone', 'printer'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"role" text NOT NULL,
	"display_name" text NOT NULL,
	"pin_hash" text,
	"email" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "users_role_ck" CHECK (role in ('owner', 'annahme'))
);
--> statement-breakpoint
ALTER TABLE "auth_attempts" ADD CONSTRAINT "auth_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_tenant_id_user_id_users_tenant_id_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_tenant_id_device_id_devices_tenant_id_id_fk" FOREIGN KEY ("tenant_id","device_id") REFERENCES "public"."devices"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "auth_sessions_device_active_uq" ON "auth_sessions" USING btree ("tenant_id","device_id") WHERE ended_at is null;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (AP-026, Plan B1; ADR 0025 Punkt 2/4/5/7, [FEST 6/7/8]):
-- Row-Level-Security, Policy und exakte Rechte in DERSELBEN Migration wie die
-- neuen Objekte. FORCE gilt auch fuer den Eigentuemer. Keine DEFAULT
-- PRIVILEGES — jede Tabelle/Spalte einzeln. Nirgends DELETE.
--
--   users         (Klasse a, Beschaeftigtendaten): SELECT/INSERT + UPDATE nur
--                 (pin_hash, active) — PIN-Reset/Deaktivieren; INSERT fuer die
--                 Laufzeitrolle ist eine genehmigte Abweichung von ADR 0025
--                 Punkt 7 (Jarvis 2026-10-13). Nie DELETE (deaktivieren statt
--                 loeschen).
--   devices       (Klasse c): SELECT/INSERT + UPDATE nur (revoked_at,
--                 last_seen_at). `token_hash`/`kind` sind unveraenderlich.
--   auth_sessions (Klasse a, kurze Frist): SELECT/INSERT + UPDATE nur
--                 (ended_at, end_reason) — eine Sitzung wird beendet, nie
--                 umgeschrieben.
--   auth_attempts (Sperr-Zaehler): SELECT/INSERT + UPDATE nur (failed_count,
--                 locked_until, updated_at).
--
-- WARUM NOT VALID an allen Fremdschluesseln oben: tenants/users/devices tragen
-- FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT loest einen
-- Validierungs-Scan aus, der die referenzierte Tabelle ohne gesetztes
-- app.tenant_id joint und mit 42704 scheitert. NOT VALID ueberspringt nur den
-- Scan der (leeren) neuen Tabellen; der FK wird bei jedem kuenftigen
-- INSERT/UPDATE voll erzwungen (Muster 0002/0003/0005/0006/0007).
--
-- LOOKUP-MODUS der Policy auf devices und auth_sessions (ADR 0025 Punkt 2/6,
-- Skill fluvo-multi-tenant „tenant-agnostischer Lookup vor gesetztem Tenant"):
-- Geraete- und Sitzungs-Token muessen den Tenant erst ABLEITEN — der Lese-Pfad
-- (`resolveDeviceByToken`/`findSessionByToken` in packages/db) kennt noch
-- keinen Tenant. Statt einer Rolle, die die Zeilen-Sicherheit umgeht, oder
-- einer SECURITY-DEFINER-Funktion (die unter FORCE RLS als Eigentuemer dieselbe
-- Policy traefe) setzt der Resolver transaktionslokal `app.auth_token_hash`.
-- Die Policy sieht dann GENAU die eine Zeile mit diesem Hash — fuer SELECT;
-- WITH CHECK (INSERT/UPDATE) verlangt weiterhin den Tenant. Ohne gesetzten
-- Lookup-Hash ist die Policy wortgleich mit der ueberall ueblichen
-- Tenant-Isolation und scheitert ohne app.tenant_id weiterhin LAUT (42704).
-- Zwei getrennte Policies gingen nicht: PostgreSQL verknuepft permissive
-- Policies mit OR und garantiert dort keine Auswertungsreihenfolge — der
-- Tenant-Zweig wuerfe 42704, obwohl der Lookup-Zweig traefe. CASE ist das von
-- PostgreSQL dokumentierte Mittel, eine Auswertungsreihenfolge zu erzwingen.
-- `nullif(…, '')`: auf einer wiederverwendeten Pool-Verbindung ist der
-- transaktionslokale Wert nach dem Commit ein leerer String, nicht NULL.
-- ============================================================================

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "users"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "devices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "devices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "devices"
	USING (
		CASE
			WHEN nullif(current_setting('app.auth_token_hash', true), '') IS NOT NULL
				THEN token_hash = current_setting('app.auth_token_hash', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "auth_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "auth_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "auth_sessions"
	USING (
		CASE
			WHEN nullif(current_setting('app.auth_token_hash', true), '') IS NOT NULL
				THEN token_hash = current_setting('app.auth_token_hash', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "auth_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "auth_attempts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "auth_attempts"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT ON "users" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("pin_hash", "active") ON "users" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "devices" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("revoked_at", "last_seen_at") ON "devices" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "auth_sessions" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("ended_at", "end_reason") ON "auth_sessions" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "auth_attempts" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("failed_count", "locked_until", "updated_at") ON "auth_attempts" TO "fluvo_app";
