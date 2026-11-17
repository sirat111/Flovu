CREATE TABLE "offer_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"offer_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"size_id" uuid,
	"role" text NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "offer_items_role_ck" CHECK (role in ('include', 'exclude'))
);
--> statement-breakpoint
CREATE TABLE "offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"price_cents" integer NOT NULL,
	"weekdays" integer[] NOT NULL,
	"order_types" text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"category_id" uuid,
	"size_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offers_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "offers_kind_ck" CHECK (kind = 'daily_price'),
	CONSTRAINT "offers_name_ck" CHECK (btrim(name) <> ''),
	CONSTRAINT "offers_price_cents_ck" CHECK (price_cents > 0),
	CONSTRAINT "offers_weekdays_ck" CHECK (array_ndims(weekdays) = 1
        and cardinality(weekdays) between 1 and 7
        and weekdays <@ array[0, 1, 2, 3, 4, 5, 6]
        and array_position(weekdays, null) is null
        and cardinality(array_positions(weekdays, 0)) <= 1
        and cardinality(array_positions(weekdays, 1)) <= 1
        and cardinality(array_positions(weekdays, 2)) <= 1
        and cardinality(array_positions(weekdays, 3)) <= 1
        and cardinality(array_positions(weekdays, 4)) <= 1
        and cardinality(array_positions(weekdays, 5)) <= 1
        and cardinality(array_positions(weekdays, 6)) <= 1),
	CONSTRAINT "offers_order_types_ck" CHECK (array_ndims(order_types) = 1
        and cardinality(order_types) between 1 and 3
        and order_types <@ array['delivery', 'pickup', 'takeaway']::text[]
        and array_position(order_types, null) is null
        and cardinality(array_positions(order_types, 'delivery')) <= 1
        and cardinality(array_positions(order_types, 'pickup')) <= 1
        and cardinality(array_positions(order_types, 'takeaway')) <= 1),
	CONSTRAINT "offers_size_needs_category_ck" CHECK (size_id is null or category_id is not null)
);
--> statement-breakpoint
ALTER TABLE "offer_items" ADD CONSTRAINT "offer_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_items" ADD CONSTRAINT "offer_items_tenant_offer_fk" FOREIGN KEY ("tenant_id","offer_id") REFERENCES "public"."offers"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_items" ADD CONSTRAINT "offer_items_tenant_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_items" ADD CONSTRAINT "offer_items_tenant_size_fk" FOREIGN KEY ("tenant_id","size_id") REFERENCES "public"."menu_category_sizes"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_tenant_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."menu_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_tenant_size_fk" FOREIGN KEY ("tenant_id","size_id") REFERENCES "public"."menu_category_sizes"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "offer_items_tenant_offer_idx" ON "offer_items" USING btree ("tenant_id","offer_id") WHERE "offer_items"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_items_tenant_offer_item_size_uq" ON "offer_items" USING btree ("tenant_id","offer_id","item_id","size_id") WHERE "offer_items"."archived_at" is null and "offer_items"."size_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_items_tenant_offer_item_any_size_uq" ON "offer_items" USING btree ("tenant_id","offer_id","item_id") WHERE "offer_items"."archived_at" is null and "offer_items"."size_id" is null;--> statement-breakpoint
CREATE INDEX "offers_tenant_current_idx" ON "offers" USING btree ("tenant_id") WHERE "offers"."archived_at" is null;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0065 Punkt 2): Angebote sind Stammdaten je Restaurant wie die Karte.
--
-- Mandantentrennung wie bei jeder Karten-Tabelle: RLS mit FORCE, Policy auf `app.tenant_id`; ohne Tenant scheitert die
-- Abfrage laut (42704). Die Fremdschluessel oben sind NOT VALID (wie Migration 0031 und 0037): Ihre Zieltabellen tragen
-- FORCE RLS, und die Pruefung bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabellen sind neu und leer;
-- fuer jede neue Zeile gelten die Fremdschluessel voll.
--
-- Rechte: Die Laufzeitrolle liest Angebote nur (ADR 0065, Folgen). Schreibrechte kommen spaltenweise mit den Befehlen
-- zum Pflegen; geloescht wird nie.
-- ============================================================================

ALTER TABLE "offers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "offers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "offers"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
ALTER TABLE "offer_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "offer_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "offer_items"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT ON "offers" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT ON "offer_items" TO "fluvo_app";
