-- ============================================================================
-- Von Hand geschrieben (ADR 0071 Punkt 6): Anmeldung am Betreiber-Bereich.
--
-- Bestehende Zeilen: Die Pflichtspalten kommen ohne Standardwert, und der CHECK der Handlungen kennt nur noch die feste
-- Liste. Liegen in einer der beiden Tabellen schon Zeilen (aus Migration 0055 ohne Anmelde-Daten oder mit Namen nach
-- dem frueheren Muster), bricht die Migration deshalb ab, statt Konten ohne Passwort oder Protokollzeilen ohne Weg
-- zu erfinden. Das Protokoll ist nur anfuegbar (Regel 7); es wird hier weder umgeschrieben noch geleert. Auf dem Server
-- sind beide Tabellen leer.
--
-- Die Vorpruefung bricht mit eigener Meldung ab, statt erst an der ersten Pflichtspalte mit „contains null values“.
-- Sie hebt dafuer das erzwungene RLS kurz auf: Es gilt auch fuer den Eigentuemer, der ohne eigene Policy keine Zeile
-- saehe. Das geschieht in der Transaktion der Migration und wird im selben Block wieder gesetzt; bricht sie ab, rollt
-- es mit zurueck.
-- ============================================================================
DO $$
BEGIN
	ALTER TABLE "operator_accounts" NO FORCE ROW LEVEL SECURITY;
	ALTER TABLE "operator_audit_log" NO FORCE ROW LEVEL SECURITY;
	IF EXISTS (SELECT 1 FROM "operator_accounts") OR EXISTS (SELECT 1 FROM "operator_audit_log") THEN
		RAISE EXCEPTION 'Migration 0057: operator_accounts oder operator_audit_log enthaelt schon Zeilen. Die Anmelde-Spalten haben keinen Standardwert, und das Protokoll wird nie umgeschrieben (ADR 0071 Punkt 6). Bestehende Betreiber-Zeilen von Hand klaeren, dann erneut einspielen.';
	END IF;
	ALTER TABLE "operator_accounts" FORCE ROW LEVEL SECURITY;
	ALTER TABLE "operator_audit_log" FORCE ROW LEVEL SECURITY;
END $$;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "login_name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "password_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "totp_secret_enc" text NOT NULL;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "totp_last_step" bigint;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "totp_failures" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "credentials_changed_at" timestamp with time zone NOT NULL;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD COLUMN "disabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD CONSTRAINT "operator_accounts_login_name_key" UNIQUE("login_name");--> statement-breakpoint
-- Dasselbe Muster wie `OPERATOR_LOGIN_NAME_PATTERN` in `@fluvo/schemas`.
ALTER TABLE "operator_accounts" ADD CONSTRAINT "operator_accounts_login_name_ck" CHECK (login_name ~ '^[a-z0-9._-]{3,32}$');--> statement-breakpoint
ALTER TABLE "operator_accounts" ADD CONSTRAINT "operator_accounts_totp_failures_ck" CHECK (totp_failures >= 0);--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD COLUMN "via" text NOT NULL;--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_account_id_operator_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."operator_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Die feste Liste `OPERATOR_AUDIT_ACTIONS` aus `@fluvo/schemas` statt des Namensmusters aus Migration 0055. Eine neue
-- Handlung braucht eine neue Migration. Dies ist die einzige CHECK-Regel der Tabelle, die `operator.signed_in` nennt.
ALTER TABLE "operator_audit_log" DROP CONSTRAINT "operator_audit_log_action_ck";--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_action_ck" CHECK (action in ('operator.account_created', 'operator.password_reset', 'operator.totp_reset', 'operator.account_unlocked', 'operator.account_disabled', 'operator.signed_in', 'operator.signed_out', 'operator.locked', 'operator.sign_in_unknown_login', 'operator.sign_in_wrong_password', 'operator.sign_in_wrong_code', 'operator.sign_in_paused', 'operator.sign_in_locked', 'operator.sign_in_disabled', 'operator.sign_in_key_mismatch'));--> statement-breakpoint
-- Das Konto fehlt genau bei einem unbekannten Namen; der eingetippte Name wird nie gespeichert.
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_account_ck" CHECK ((action = 'operator.sign_in_unknown_login') = (account_id is null));--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_via_ck" CHECK (via in ('web', 'server_command'));--> statement-breakpoint
-- Der Befehl `status` sucht die Zeilen eines Kontos je Handlung, neueste zuerst; ohne Index laese er die ganze Tabelle.
CREATE INDEX "operator_audit_log_account_action_seq_idx" ON "operator_audit_log" USING btree ("account_id","action","seq");--> statement-breakpoint

-- ============================================================================
-- Rechte von `fluvo_operator`. Server und Befehl melden sich beide so an; dass nur der Befehl Konten anlegt,
-- entsperrt, abschaltet und Passwort oder Code neu setzt, sichert eine Importregel im Code, nicht die Datenbank.
-- Aendern darf die Rolle nur die Spalten der Anmeldung, nie `id`, `login_name` oder `created_at`; loeschen und leeren
-- weiter nie. Unter erzwungenem RLS braucht das Aendern eine eigene Policy, sonst traefe es keine Zeile. Ins Protokoll
-- fuegt sie Handlung, Konto und Weg ein; Zeit und laufende Nummer setzt weiter die Datenbank. `fluvo_app` bekommt
-- nichts.
-- ============================================================================
CREATE POLICY "operator_update" ON "operator_accounts"
	FOR UPDATE
	TO "fluvo_operator"
	USING (true)
	WITH CHECK (true);--> statement-breakpoint
GRANT UPDATE ("password_hash", "totp_secret_enc", "totp_last_step", "totp_failures", "credentials_changed_at", "locked_at", "disabled_at") ON "operator_accounts" TO "fluvo_operator";--> statement-breakpoint
GRANT INSERT ("account_id", "via") ON "operator_audit_log" TO "fluvo_operator";
