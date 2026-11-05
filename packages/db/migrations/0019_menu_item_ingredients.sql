CREATE TABLE "menu_item_ingredients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"credit_cents" integer DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "menu_item_ingredients_tenant_item_id_uq" UNIQUE("tenant_id","item_id","id"),
	CONSTRAINT "menu_item_ingredients_credit_cents_ck" CHECK (credit_cents >= 0)
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "removals_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "credit_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_item_ingredients" ADD CONSTRAINT "menu_item_ingredients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_item_ingredients" ADD CONSTRAINT "menu_item_ingredients_tenant_id_item_id_menu_items_tenant_id_id_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "menu_item_ingredients_tenant_item_idx" ON "menu_item_ingredients" USING btree ("tenant_id","item_id");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_credit_cents_ck" CHECK (credit_cents >= 0);--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0049): Row-Level-Security und exakte Rechte in DERSELBEN Migration wie die
-- Tabelle. fluvo_app liest nur; die Schreibrechte kommen mit der Pflege-Seite des Inhabers.
--
-- NOT VALID an den beiden FKs oben, weil `tenants` und `menu_items` FORCE RLS tragen: Der
-- Validierungs-Scan scheiterte ohne app.tenant_id mit 42704 (Muster 0003/0004). Die Tabelle ist neu und
-- leer, jeder kuenftige Schreibzugriff wird voll geprueft; drizzle-kit verfolgt NOT VALID nicht.
-- ============================================================================

ALTER TABLE "menu_item_ingredients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_item_ingredients" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_item_ingredients"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT ON "menu_item_ingredients" TO "fluvo_app";
