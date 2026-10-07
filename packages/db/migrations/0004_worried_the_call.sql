CREATE TABLE "menu_option_variant_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"surcharge_cents" integer NOT NULL,
	CONSTRAINT "menu_option_variant_prices_tenant_option_variant_uq" UNIQUE("tenant_id","option_id","variant_id"),
	CONSTRAINT "menu_option_variant_prices_surcharge_cents_ck" CHECK (surcharge_cents >= 0)
);
--> statement-breakpoint
CREATE TABLE "menu_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "menu_options_tenant_item_id_uq" UNIQUE("tenant_id","item_id","id")
);
--> statement-breakpoint
-- Von Hand vorgezogen: Der dreispaltige FK `menu_option_variant_prices → menu_item_variants` unten
-- braucht dieses Unique als Ziel. drizzle-kit generiert es sonst NACH dem FK (42830). Reine
-- Reihenfolge-Korrektur, DDL unveraendert.
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_tenant_item_id_uq" UNIQUE("tenant_id","item_id","id");--> statement-breakpoint
ALTER TABLE "menu_option_variant_prices" ADD CONSTRAINT "menu_option_variant_prices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_option_variant_prices" ADD CONSTRAINT "menu_option_variant_prices_tenant_id_item_id_option_id_menu_options_tenant_id_item_id_id_fk" FOREIGN KEY ("tenant_id","item_id","option_id") REFERENCES "public"."menu_options"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_option_variant_prices" ADD CONSTRAINT "menu_option_variant_prices_tenant_id_item_id_variant_id_menu_item_variants_tenant_id_item_id_id_fk" FOREIGN KEY ("tenant_id","item_id","variant_id") REFERENCES "public"."menu_item_variants"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_options" ADD CONSTRAINT "menu_options_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_options" ADD CONSTRAINT "menu_options_tenant_id_item_id_menu_items_tenant_id_id_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "menu_option_variant_prices_tenant_item_idx" ON "menu_option_variant_prices" USING btree ("tenant_id","item_id");--> statement-breakpoint
CREATE INDEX "menu_options_tenant_item_idx" ON "menu_options" USING btree ("tenant_id","item_id");

-- ============================================================================
-- Von Hand ergänzt (AP-021, Plan B2): Row-Level-Security, Policies und exakte
-- Rechte in DERSELBEN Migration wie die Options-Tabellen. current_setting
-- ('app.tenant_id') OHNE missing_ok; FORCE gilt auch für den Eigentümer. Keine
-- DEFAULT PRIVILEGES — jede Tabelle bekommt ihre Rechte hier einzeln:
--   menu_options / menu_option_variant_prices: Klasse-c-Stammdaten, im Piloten
--     nur GELESEN → fluvo_app NUR SELECT. INSERT/UPDATE kommen mit dem
--     Pflegebefehl (architect-Entscheidung, nichts auf Vorrat; Seed über die
--     Eigentümer-Rolle).
--
-- WARUM NOT VALID an den direkten `tenant_id → tenants`-Fremdschlüsseln oben:
-- `tenants` trägt FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT löst
-- einen Validierungs-Scan aus, der `tenants` joint und ohne app.tenant_id mit
-- 42704 scheitert. NOT VALID überspringt den Validierungs-Scan — der
-- Fremdschlüssel wird bei jedem künftigen INSERT/UPDATE voll erzwungen
-- (Muster 0003).
--
-- Ebenso NOT VALID an den dreispaltigen FKs, die auf Tabellen mit BEREITS
-- aktiver FORCE RLS zeigen (`menu_items`/`menu_item_variants`, RLS seit
-- Migration 0001): PostgreSQL wertet beim ADD CONSTRAINT die RLS-Policy der
-- referenzierten Tabelle aus (current_setting('app.tenant_id')) und scheitert
-- ohne gesetzten Tenant mit 42704 — auch wenn die neue Tabelle leer ist. Der
-- FK `menu_option_variant_prices → menu_options` bleibt dagegen VALIDIERT:
-- `menu_options` bekommt seine RLS erst WEITER UNTEN in dieser Migration, ist
-- beim FK-ADD also noch ohne Policy. Fachlich ist das einerlei — alle neuen
-- Tabellen sind leer, es gibt keine Altzeilen; der Schutz greift für jeden
-- künftigen Schreibzugriff voll. drizzle-kit verfolgt NOT VALID nicht → kein
-- Drift bei generate.
-- ============================================================================

ALTER TABLE "menu_options" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_options" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_options"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "menu_option_variant_prices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_option_variant_prices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_option_variant_prices"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT ON "menu_options" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT ON "menu_option_variant_prices" TO "fluvo_app";