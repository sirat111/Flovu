CREATE TABLE "operator_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operator_audit_log" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "operator_audit_log_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"action" text NOT NULL,
	CONSTRAINT "operator_audit_log_action_ck" CHECK (action ~ '^[a-z][a-z0-9._]{0,63}$')
);
--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0069 A): Tabellen des Betreiber-Bereichs.
--
-- `operator_accounts` und `operator_audit_log` gehoeren keinem Restaurant und tragen keine `tenant_id` — die vom
-- Inhaber zugestimmte Ausnahme von Regel 6. Getrennt wird hier ueber die Rolle statt ueber den Tenant: Nur
-- `fluvo_operator` bekommt Rechte und Policies, die Laufzeitrolle `fluvo_app` keinerlei Recht. RLS ist trotzdem an und
-- erzwungen (FORCE gilt auch fuer den Eigentuemer): Bekaeme eine andere Rolle spaeter doch ein Tabellenrecht, saehe sie
-- ohne eigene Policy keine Zeile. Jede Policy gilt genau `TO fluvo_operator`; deshalb muss die Rolle vor dieser
-- Migration existieren (docker/postgres/init/40-fluvo-operator-role.sh), sonst bricht sie ab.
--
-- Das Protokoll ist nur anfuegbar wie `order_events` (Regel 7): `fluvo_operator` darf lesen und einfuegen, nie aendern,
-- loeschen oder leeren. Einfuegen darf sie nur die Spalte `action`: Zeitpunkt und laufende Nummer setzt die Datenbank,
-- nie der Betreiber-Code (auch nicht per OVERRIDING SYSTEM VALUE). `action` ist ein fester Name der Handlung, kein
-- Freitext: Der CHECK oben traegt dasselbe Muster wie `OPERATOR_AUDIT_ACTION_PATTERN` in `@fluvo/schemas` und greift
-- auch bei direktem SQL. Die Konten darf sie lesen und anlegen; aendern,
-- loeschen oder leeren nicht — heute gibt es an ihnen nichts zu aendern. Je Befehl eine eigene Policy, damit ein
-- spaeter vergebenes Recht nicht still durch eine Policy fuer alle Befehle gedeckt ist.
--
-- Es gibt keine DEFAULT PRIVILEGES zugunsten von `fluvo_app` (jede Migration vergibt einzeln). Die REVOKEs halten das
-- trotzdem an der Tabelle selbst fest, damit kein frueher oder spaeter gesetztes Standardrecht hier durchschlaegt.
-- ============================================================================
REVOKE ALL ON "operator_accounts" FROM PUBLIC, "fluvo_app";--> statement-breakpoint
REVOKE ALL ON "operator_audit_log" FROM PUBLIC, "fluvo_app";--> statement-breakpoint
ALTER TABLE "operator_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "operator_accounts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "operator_audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "operator_audit_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "operator_read" ON "operator_accounts"
	FOR SELECT
	TO "fluvo_operator"
	USING (true);--> statement-breakpoint
CREATE POLICY "operator_create" ON "operator_accounts"
	FOR INSERT
	TO "fluvo_operator"
	WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "operator_read" ON "operator_audit_log"
	FOR SELECT
	TO "fluvo_operator"
	USING (true);--> statement-breakpoint
CREATE POLICY "operator_append" ON "operator_audit_log"
	FOR INSERT
	TO "fluvo_operator"
	WITH CHECK (true);--> statement-breakpoint
GRANT SELECT, INSERT ON "operator_accounts" TO "fluvo_operator";--> statement-breakpoint
GRANT SELECT, INSERT ("action") ON "operator_audit_log" TO "fluvo_operator";
