CREATE TABLE "operator_contract_versions" (
	"tenant_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_from" date NOT NULL,
	"status" text NOT NULL,
	"commission_rate_bp" integer NOT NULL,
	"setup_fee_cents" integer NOT NULL,
	"minimum_cents" integer,
	"base_price_cents" integer NOT NULL,
	"kitchen_price_cents" integer,
	"kitchen_station_price_cents" integer,
	"kitchen_station_count" integer,
	"driver_price_cents" integer,
	"website_price_cents" integer,
	"phone_ai_price_cents" integer,
	"whatsapp_price_cents" integer,
	CONSTRAINT "operator_contract_versions_tenant_id_version_no_pk" PRIMARY KEY("tenant_id","version_no"),
	CONSTRAINT "operator_contract_versions_version_no_ck" CHECK (version_no >= 1),
	CONSTRAINT "operator_contract_versions_valid_from_ck" CHECK (valid_from between '2020-01-01' and '2099-12-31'),
	CONSTRAINT "operator_contract_versions_status_ck" CHECK (status in ('setup', 'active', 'paused', 'cancelled')),
	CONSTRAINT "operator_contract_versions_commission_rate_ck" CHECK (commission_rate_bp between 0 and 10000),
	CONSTRAINT "operator_contract_versions_cents_ck" CHECK (setup_fee_cents between 0 and 10000000 and base_price_cents between 0 and 10000000 and kitchen_price_cents between 0 and 10000000 and kitchen_station_price_cents between 0 and 10000000 and driver_price_cents between 0 and 10000000 and website_price_cents between 0 and 10000000 and phone_ai_price_cents between 0 and 10000000 and whatsapp_price_cents between 0 and 10000000),
	CONSTRAINT "operator_contract_versions_minimum_ck" CHECK (minimum_cents between 1 and 10000000),
	CONSTRAINT "operator_contract_versions_kitchen_station_count_ck" CHECK (kitchen_station_count between 1 and 99),
	CONSTRAINT "operator_contract_versions_kitchen_station_pair_ck" CHECK ((kitchen_station_price_cents is null) = (kitchen_station_count is null)),
	CONSTRAINT "operator_contract_versions_kitchen_station_needs_kitchen_ck" CHECK (kitchen_station_price_cents is null or kitchen_price_cents is not null),
	CONSTRAINT "operator_contract_versions_minimum_needs_ai_ck" CHECK (minimum_cents is null or phone_ai_price_cents is not null or whatsapp_price_cents is not null)
);
--> statement-breakpoint
ALTER TABLE "operator_contract_versions" ADD CONSTRAINT "operator_contract_versions_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant_directory"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0069, Nachtrag 2026-12-22): Rechte und Policies des Vertrags je Kunde.
--
-- Fassungen werden nur angefuegt. `fluvo_operator` liest alle Zeilen und fuegt nur fuer den Kunden an, den seine
-- Transaktion in `app.operator_customer_id` nennt; ohne diese Einstellung scheitert jedes Anfuegen (bewusst ohne
-- `missing_ok`). Kein Aendern, Loeschen oder Leeren, fuer keine Rolle: Die Eigentuemerin hat keine Policy und gibt diese
-- Rechte an der eigenen Tabelle ab; `fluvo_app` und PUBLIC haben kein Recht. Die Anlagezeit setzt die Datenbank.
-- ============================================================================
REVOKE ALL ON "operator_contract_versions" FROM PUBLIC, "fluvo_app";--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "operator_contract_versions" FROM CURRENT_USER;--> statement-breakpoint
ALTER TABLE "operator_contract_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "operator_contract_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "operator_read" ON "operator_contract_versions"
	FOR SELECT
	TO "fluvo_operator"
	USING (true);--> statement-breakpoint
CREATE POLICY "operator_append" ON "operator_contract_versions"
	FOR INSERT
	TO "fluvo_operator"
	WITH CHECK (tenant_id = current_setting('app.operator_customer_id')::uuid);--> statement-breakpoint
GRANT SELECT ON "operator_contract_versions" TO "fluvo_operator";--> statement-breakpoint
GRANT INSERT ("tenant_id", "version_no", "valid_from", "status", "commission_rate_bp", "setup_fee_cents", "minimum_cents", "base_price_cents", "kitchen_price_cents", "kitchen_station_price_cents", "kitchen_station_count", "driver_price_cents", "website_price_cents", "phone_ai_price_cents", "whatsapp_price_cents") ON "operator_contract_versions" TO "fluvo_operator";
