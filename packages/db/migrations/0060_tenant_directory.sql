CREATE TABLE "tenant_directory" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"name" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "operator_audit_log" DROP CONSTRAINT "operator_audit_log_action_ck";--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD COLUMN "customer_tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_customer_ck" CHECK ((action in ('operator.contract_versioned', 'operator.billing_details_changed')) = (customer_tenant_id is not null));--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_action_ck" CHECK (action in ('operator.account_created', 'operator.password_reset', 'operator.totp_reset', 'operator.account_unlocked', 'operator.account_disabled', 'operator.signed_in', 'operator.signed_out', 'operator.locked', 'operator.sign_in_unknown_login', 'operator.sign_in_wrong_password', 'operator.sign_in_wrong_code', 'operator.sign_in_paused', 'operator.sign_in_locked', 'operator.sign_in_disabled', 'operator.sign_in_key_mismatch', 'operator.price_list_versioned', 'operator.contract_versioned', 'operator.billing_details_changed'));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0069, Nachtrag 2026-12-10): Verzeichnis der Restaurants im Betreiber-Teil.
--
-- Die erste Tabelle der zweiten Sorte im Betreiber-Teil: Sie traegt `tenant_id` und RLS, `fluvo_operator` liest sie
-- ueber alle Restaurants und schreibt nie. Auf `tenants` bleibt die Rolle ohne jedes Recht. `fluvo_app` bekommt
-- keinerlei Recht. Geschrieben wird nur von der Wartungsrolle, die diese Migration ausfuehrt (`CURRENT_USER`,
-- Eigentuemerin der Tabellen), immer unter dem gesetzten `app.tenant_id` eines Restaurants:
--  - anlegen in `createTenant`, in derselben Transaktion wie das Restaurant; die Policy laesst nur die Zeile des
--    gerade angelegten Restaurants zu;
--  - den Namen leeren (NULL), die einzige erlaubte Aenderung: Nach dem Loeschen eines Restaurants braucht die
--    Abrechnung ihn nicht mehr, und er gilt vorsichtshalber als Personendatum. Das Spaltenrecht gilt nur `name`, die
--    Policy nur der Zeile des gesetzten Restaurants und nur dem Ergebnis NULL; Kennung und Anlagedatum bleiben.
-- Ohne eigene Lese-Policy sieht die Wartungsrolle unter dem erzwungenen RLS keine Zeile; geleert wird deshalb ohne
-- WHERE, die Policy waehlt die Zeile.
--
-- Kein Umbenennen, kein Loeschen, kein Leeren der Tabelle, fuer keine Rolle: keine Policy dafuer, und die Eigentuemerin
-- gibt diese Rechte an der eigenen Tabelle ab. Kein Fremdschluessel auf `tenants`: Die Zeile bleibt, wenn das
-- Restaurant geloescht wird.
-- ============================================================================
REVOKE ALL ON "tenant_directory" FROM PUBLIC, "fluvo_app";--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "tenant_directory" FROM CURRENT_USER;--> statement-breakpoint
GRANT UPDATE ("name") ON "tenant_directory" TO CURRENT_USER;--> statement-breakpoint
ALTER TABLE "tenant_directory" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_directory" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "operator_read" ON "tenant_directory"
	FOR SELECT
	TO "fluvo_operator"
	USING (true);--> statement-breakpoint
CREATE POLICY "tenant_create" ON "tenant_directory"
	FOR INSERT
	TO CURRENT_USER
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_clear_name" ON "tenant_directory"
	FOR UPDATE
	TO CURRENT_USER
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (name IS NULL AND tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT ON "tenant_directory" TO "fluvo_operator";--> statement-breakpoint

-- Einmaliger Nachtrag: Jedes bestehende Restaurant bekommt seine Zeile mit Name und Anlagedatum aus `tenants`. Unter
-- dem erzwungenen RLS saehe die Eigentuemerin ohne gesetztes Restaurant keine Zeile von `tenants`; FORCE wird dafuer
-- in dieser Transaktion kurz aufgehoben und im selben Block wieder gesetzt. Bricht etwas ab, rollt es mit zurueck.
-- Bestehende Verzeichniszeilen bleiben unberuehrt.
DO $$
BEGIN
	ALTER TABLE "tenants" NO FORCE ROW LEVEL SECURITY;
	ALTER TABLE "tenant_directory" NO FORCE ROW LEVEL SECURITY;
	INSERT INTO "tenant_directory" ("tenant_id", "name", "created_at")
		SELECT "id", "name", "created_at" FROM "tenants"
		ON CONFLICT ("tenant_id") DO NOTHING;
	ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
	ALTER TABLE "tenant_directory" FORCE ROW LEVEL SECURITY;
END $$;--> statement-breakpoint

-- Leer ist nur NULL, nie ein leerer Text. Erst nach dem Nachtrag und NOT VALID: `tenants.name` traegt keinen CHECK gegen
-- einen leeren Namen, und der Nachtrag uebernimmt ihn, wie er ist; ein gueltiger CHECK liesse die Migration daran
-- scheitern. So gilt er fuer jede neue und jede geaenderte Zeile, eine leere Bestandszeile bleibt stehen und erscheint im
-- Betreiber-Bereich als ungueltig (`listTenantDirectory`), bis ihr Name geleert ist.
ALTER TABLE "tenant_directory" ADD CONSTRAINT "tenant_directory_name_ck" CHECK (name is null or name <> '') NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Protokoll: `fluvo_operator` fuegt zusaetzlich die Kennung des Kunden ein. Ein Fremdschluessel fehlt bewusst.
-- ============================================================================
GRANT INSERT ("customer_tenant_id") ON "operator_audit_log" TO "fluvo_operator";
