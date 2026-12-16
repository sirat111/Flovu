CREATE TABLE "operator_price_list_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "operator_price_list_versions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_from" date NOT NULL,
	"commission_rate_bp" integer NOT NULL,
	"setup_fee_cents" integer NOT NULL,
	"base_price_cents" integer NOT NULL,
	"kitchen_price_cents" integer NOT NULL,
	"kitchen_station_price_cents" integer NOT NULL,
	"driver_price_cents" integer NOT NULL,
	"website_price_cents" integer NOT NULL,
	"phone_ai_price_cents" integer NOT NULL,
	"whatsapp_price_cents" integer NOT NULL,
	CONSTRAINT "operator_price_list_versions_seq_key" UNIQUE("seq"),
	CONSTRAINT "operator_price_list_versions_valid_from_ck" CHECK (valid_from between '0001-01-01' and '9999-12-31'),
	CONSTRAINT "operator_price_list_versions_commission_rate_ck" CHECK (commission_rate_bp between 0 and 10000),
	CONSTRAINT "operator_price_list_versions_cents_ck" CHECK (setup_fee_cents between 0 and 10000000 and base_price_cents between 0 and 10000000 and kitchen_price_cents between 0 and 10000000 and kitchen_station_price_cents between 0 and 10000000 and driver_price_cents between 0 and 10000000 and website_price_cents between 0 and 10000000 and phone_ai_price_cents between 0 and 10000000 and whatsapp_price_cents between 0 and 10000000)
);
--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0069 A): Preisliste des Betreiber-Bereichs, eine Tabelle ohne `tenant_id`.
--
-- Sie gehoert keinem Restaurant (Ausnahme von Regel 6 wie `operator_accounts`). Getrennt wird ueber die Rolle: Nur
-- `fluvo_operator` bekommt Rechte und Policies, `fluvo_app` keinerlei Recht. RLS ist trotzdem an und erzwungen, jede
-- Policy gilt genau `TO fluvo_operator`.
--
-- Eine Fassung wird nie geaendert, geloescht oder geleert; berichtigt wird mit einer neuen Fassung desselben Datums.
-- Deshalb nur Lesen und Anfuegen, ohne Policy und Recht fuer alles andere. Einfuegen darf die Rolle nur die Werte:
-- Kennung, laufende Nummer und Zeitpunkt setzt die Datenbank, denn die Nummer entscheidet, welche von zwei Fassungen
-- desselben Datums gilt. Die Obergrenze der Betraege und des Satzes steht auch in `@fluvo/schemas`; hier greift sie
-- auch bei direktem SQL.
-- ============================================================================
REVOKE ALL ON "operator_price_list_versions" FROM PUBLIC, "fluvo_app";--> statement-breakpoint
ALTER TABLE "operator_price_list_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "operator_price_list_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "operator_read" ON "operator_price_list_versions"
	FOR SELECT
	TO "fluvo_operator"
	USING (true);--> statement-breakpoint
CREATE POLICY "operator_append" ON "operator_price_list_versions"
	FOR INSERT
	TO "fluvo_operator"
	WITH CHECK (true);--> statement-breakpoint
GRANT SELECT, INSERT ("valid_from", "commission_rate_bp", "setup_fee_cents", "base_price_cents", "kitchen_price_cents", "kitchen_station_price_cents", "driver_price_cents", "website_price_cents", "phone_ai_price_cents", "whatsapp_price_cents") ON "operator_price_list_versions" TO "fluvo_operator";
