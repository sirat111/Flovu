CREATE TABLE "order_counters" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"next_order_number" bigint DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_customer_details" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contact_name" text,
	"contact_phone" text,
	"note" text,
	CONSTRAINT "order_customer_details_tenant_order_uq" UNIQUE("tenant_id","order_id")
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"position_no" integer NOT NULL,
	"item_name_snapshot" text NOT NULL,
	"variant_name_snapshot" text,
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"tax_rate" text NOT NULL,
	"tax_cents" integer,
	"options_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"line_total_cents" integer NOT NULL,
	CONSTRAINT "order_items_tenant_order_revision_position_uq" UNIQUE("tenant_id","order_id","revision","position_no"),
	CONSTRAINT "order_items_tax_rate_ck" CHECK (tax_rate in ('standard', 'reduced')),
	CONSTRAINT "order_items_quantity_ck" CHECK (quantity > 0),
	CONSTRAINT "order_items_unit_price_cents_ck" CHECK (unit_price_cents >= 0),
	CONSTRAINT "order_items_line_total_cents_ck" CHECK (line_total_cents >= 0),
	CONSTRAINT "order_items_revision_ck" CHECK (revision > 0),
	CONSTRAINT "order_items_position_no_ck" CHECK (position_no > 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_number" text NOT NULL,
	"order_type" text NOT NULL,
	"status" text NOT NULL,
	"current_revision" integer DEFAULT 1 NOT NULL,
	"business_date" date NOT NULL,
	"is_preorder" boolean DEFAULT false NOT NULL,
	"is_test" boolean DEFAULT false NOT NULL,
	"channel" text NOT NULL,
	"acknowledged" boolean DEFAULT false NOT NULL,
	"subtotal_cents" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_tenant_order_number_uq" UNIQUE("tenant_id","order_number"),
	CONSTRAINT "orders_tenant_idempotency_uq" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "orders_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "orders_status_ck" CHECK (status in ('received', 'delivered', 'handed_over', 'ended_unpaid', 'cancelled')),
	CONSTRAINT "orders_order_type_ck" CHECK (order_type in ('delivery', 'pickup', 'takeaway')),
	CONSTRAINT "orders_channel_ck" CHECK (channel in ('voice', 'manual')),
	CONSTRAINT "orders_subtotal_cents_ck" CHECK (subtotal_cents >= 0),
	CONSTRAINT "orders_total_cents_ck" CHECK (total_cents >= 0),
	CONSTRAINT "orders_current_revision_ck" CHECK (current_revision > 0)
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "require_name_takeaway" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "business_day_cutoff" time DEFAULT '04:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_counters" ADD CONSTRAINT "order_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD CONSTRAINT "order_customer_details_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD CONSTRAINT "order_customer_details_tenant_id_order_id_orders_tenant_id_id_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_tenant_id_order_id_orders_tenant_id_id_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "order_items_tenant_order_idx" ON "order_items" USING btree ("tenant_id","order_id");--> statement-breakpoint
CREATE INDEX "orders_tenant_status_idx" ON "orders" USING btree ("tenant_id","status");--> statement-breakpoint

-- ============================================================================
-- Von Hand ergänzt (AP-019, Plan B2): Row-Level-Security, Policies und exakte
-- Rechte in DERSELBEN Migration wie die Bestell-Tabellen. current_setting
-- ('app.tenant_id') OHNE missing_ok; FORCE gilt auch für den Eigentümer. Keine
-- DEFAULT PRIVILEGES — jede Tabelle bekommt ihre Rechte hier einzeln:
--   orders / order_items / order_customer_details: Belegdaten, append-only →
--     fluvo_app nur SELECT, INSERT (kein UPDATE, kein DELETE; [FEST 7]-Lesart
--     für Belege, Fassungen statt Überschreiben, Löschung der Klasse-a-Zeile
--     läuft später über den Betreiber-Pfad, nicht über die Laufzeitrolle).
--   order_counters: Bestellnummern-Zähler → SELECT, INSERT, UPDATE (UPDATE …
--     RETURNING je Tenant), kein DELETE.
--
-- WARUM NOT VALID an den `tenant_id → tenants`-Fremdschlüsseln oben: `tenants`
-- trägt FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT löst einen
-- Validierungs-Scan aus, der `tenants` joint und ohne app.tenant_id mit 42704
-- scheitert. NOT VALID überspringt nur den Scan der (leeren) neuen Tabellen —
-- der Fremdschlüssel wird bei jedem künftigen INSERT/UPDATE voll erzwungen. Die
-- Mandanten-Wand läuft über die zusammengesetzten FKs (tenant_id, order_id),
-- die normal validiert sind. drizzle-kit verfolgt NOT VALID nicht → kein Drift.
--
-- Der im Plan vorgesehene FK `order_events (tenant_id, order_id) → orders` wird
-- hier NICHT angelegt: Die bestehenden AP-017-Tests schreiben bestellbezogene
-- Ereignisse mit frei gewählten order_ids ohne orders-Zeile (event-seq,
-- append-order-event-idempotency, seq-order-invariant) und würden mit 23503
-- brechen. Offen gemeldet (AP-019 Phase 3), Entscheidung Sirat/architect.
-- ============================================================================

ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "orders"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_items"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "order_customer_details" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_customer_details" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_customer_details"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "order_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_counters" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_counters"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT ON "orders" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "order_items" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "order_customer_details" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "order_counters" TO "fluvo_app";
