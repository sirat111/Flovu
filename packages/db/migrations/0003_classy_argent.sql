CREATE TABLE "closures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"date_from" date NOT NULL,
	"date_to" date NOT NULL,
	"special_open" time,
	"special_close" time,
	CONSTRAINT "closures_kind_ck" CHECK (kind in ('ruhetag', 'urlaub', 'feiertag', 'sonderzeit')),
	CONSTRAINT "closures_date_range_ck" CHECK (date_to >= date_from),
	CONSTRAINT "closures_special_times_ck" CHECK ((kind = 'sonderzeit' and special_open is not null and special_close is not null) or (kind <> 'sonderzeit' and special_open is null and special_close is null))
);
--> statement-breakpoint
CREATE TABLE "delivery_zone_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"zone_id" uuid NOT NULL,
	"postal_code" text NOT NULL,
	"district" text
);
--> statement-breakpoint
CREATE TABLE "delivery_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"delivery_time_minutes" integer,
	"delivery_fee_cents" integer,
	"min_order_cents" integer,
	CONSTRAINT "delivery_zones_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "delivery_zones_delivery_time_minutes_ck" CHECK (delivery_time_minutes >= 0),
	CONSTRAINT "delivery_zones_delivery_fee_cents_ck" CHECK (delivery_fee_cents >= 0),
	CONSTRAINT "delivery_zones_min_order_cents_ck" CHECK (min_order_cents >= 0)
);
--> statement-breakpoint
CREATE TABLE "opening_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"open_time" time NOT NULL,
	"close_time" time NOT NULL,
	CONSTRAINT "opening_hours_weekday_ck" CHECK (weekday between 0 and 6)
);
--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "delivery_street" text;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "delivery_house_number" text;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "delivery_postal_code" text;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "delivery_city_district" text;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "delivery_floor" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_zone_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_fee_cents" integer;--> statement-breakpoint
ALTER TABLE "closures" ADD CONSTRAINT "closures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "delivery_zone_areas" ADD CONSTRAINT "delivery_zone_areas_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "delivery_zone_areas" ADD CONSTRAINT "delivery_zone_areas_tenant_id_zone_id_delivery_zones_tenant_id_id_fk" FOREIGN KEY ("tenant_id","zone_id") REFERENCES "public"."delivery_zones"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_zones" ADD CONSTRAINT "delivery_zones_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "opening_hours" ADD CONSTRAINT "opening_hours_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "closures_tenant_date_from_idx" ON "closures" USING btree ("tenant_id","date_from");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_zone_areas_tenant_postal_district_uq" ON "delivery_zone_areas" USING btree ("tenant_id",replace("postal_code", ' ', ''),lower(trim(coalesce("district", ''))));--> statement-breakpoint
CREATE INDEX "opening_hours_tenant_weekday_idx" ON "opening_hours" USING btree ("tenant_id","weekday");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_id_delivery_zone_id_delivery_zones_tenant_id_id_fk" FOREIGN KEY ("tenant_id","delivery_zone_id") REFERENCES "public"."delivery_zones"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_delivery_fee_cents_ck" CHECK (delivery_fee_cents >= 0);

-- ============================================================================
-- Von Hand ergänzt (AP-020, Plan B2): Row-Level-Security, Policies und exakte
-- Rechte in DERSELBEN Migration wie die Stammdaten-Tabellen. current_setting
-- ('app.tenant_id') OHNE missing_ok; FORCE gilt auch für den Eigentümer. Keine
-- DEFAULT PRIVILEGES — jede Tabelle bekommt ihre Rechte hier einzeln:
--   delivery_zones / delivery_zone_areas / opening_hours / closures: Klasse-c-
--     Stammdaten, im Piloten nur GELESEN → fluvo_app NUR SELECT. INSERT/UPDATE
--     kommen mit dem Pflegebefehl (architect-Entscheidung 6, nichts auf Vorrat).
--   orders / order_customer_details: nur neue nullable Spalten; die Rechte aus
--     Migration 0002 gelten unverändert auf Tabellenebene.
--
-- WARUM NOT VALID an den `tenant_id → tenants`-Fremdschlüsseln oben: `tenants`
-- trägt FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT löst einen
-- Validierungs-Scan aus, der `tenants` joint und ohne app.tenant_id mit 42704
-- scheitert. NOT VALID überspringt nur den Scan der (leeren) neuen Tabellen —
-- der Fremdschlüssel wird bei jedem künftigen INSERT/UPDATE voll erzwungen
-- (Muster 0001/0002). Ebenso NOT VALID am zusammengesetzten FK
-- `orders (tenant_id, delivery_zone_id) → delivery_zones`: `orders` ist eine
-- BESTEHENDE Tabelle mit FORCE RLS und kann Zeilen tragen; der Validierungs-
-- Scan würde unter RLS ohne Tenant-Kontext ebenfalls mit 42704 scheitern. Alle
-- Altzeilen haben delivery_zone_id NULL, es gibt also nichts zu validieren.
-- drizzle-kit verfolgt NOT VALID nicht → kein Drift bei generate.
-- ============================================================================

ALTER TABLE "delivery_zones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_zones" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "delivery_zones"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "delivery_zone_areas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_zone_areas" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "delivery_zone_areas"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "opening_hours" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "opening_hours" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "opening_hours"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "closures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closures" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "closures"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT ON "delivery_zones" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT ON "delivery_zone_areas" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT ON "opening_hours" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT ON "closures" TO "fluvo_app";
