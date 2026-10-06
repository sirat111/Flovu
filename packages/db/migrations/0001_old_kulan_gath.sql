CREATE TABLE "menu_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"menu_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "menu_categories_tenant_id_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "menu_item_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price_cents" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "menu_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"tax_rate" text NOT NULL,
	"allergens" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"available" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "menu_items_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "menu_items_tax_rate_ck" CHECK (tax_rate in ('standard', 'reduced'))
);
--> statement-breakpoint
CREATE TABLE "menus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menus_tenant_id_uq" UNIQUE("tenant_id"),
	CONSTRAINT "menus_tenant_id_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_tenant_id_menu_id_menus_tenant_id_id_fk" FOREIGN KEY ("tenant_id","menu_id") REFERENCES "public"."menus"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_tenant_id_item_id_menu_items_tenant_id_id_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_tenant_id_category_id_menu_categories_tenant_id_id_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."menu_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menus" ADD CONSTRAINT "menus_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "menu_categories_tenant_menu_idx" ON "menu_categories" USING btree ("tenant_id","menu_id");--> statement-breakpoint
CREATE INDEX "menu_item_variants_tenant_item_idx" ON "menu_item_variants" USING btree ("tenant_id","item_id");--> statement-breakpoint
CREATE INDEX "menu_items_tenant_category_idx" ON "menu_items" USING btree ("tenant_id","category_id");--> statement-breakpoint

-- ============================================================================
-- Von Hand ergänzt (AP-018, architect-Entscheidung 5): Row-Level-Security,
-- Policies und exakte Rechte in DERSELBEN Migration wie die Karten-Tabellen.
-- current_setting('app.tenant_id') OHNE missing_ok; FORCE gilt auch für den
-- Eigentümer. Keine DEFAULT PRIVILEGES — jede Tabelle bekommt ihre Rechte hier
-- einzeln: fluvo_app darf SELECT/INSERT/UPDATE, aber KEIN DELETE
-- („Entfernen" = Archivieren, Runde 59 — endgültig gelöscht wird nichts).
--
-- WARUM NOT VALID an den `tenant_id → tenants`-Fremdschlüsseln oben: `tenants`
-- trägt seit Migration 0000 FORCE ROW LEVEL SECURITY. Ein normaler ADD CONSTRAINT
-- löst einen Validierungs-Scan aus, der `tenants` joint; da bei der Migration kein
-- app.tenant_id gesetzt ist, scheitert die RLS-Policy mit 42704. NOT VALID
-- überspringt nur den Scan der (leeren) neuen Tabellen — der Fremdschlüssel wird
-- bei jedem künftigen INSERT/UPDATE voll erzwungen. Die Mandanten-Wand läuft
-- ohnehin über die zusammengesetzten FKs (tenant_id, parent_id), die normal
-- validiert sind. drizzle-kit verfolgt NOT VALID nicht → kein Drift bei generate.
-- ============================================================================

ALTER TABLE "menus" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menus" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menus"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "menu_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_categories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_categories"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "menu_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_items"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "menu_item_variants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_item_variants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_item_variants"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON "menus" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "menu_categories" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "menu_items" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "menu_item_variants" TO "fluvo_app";