CREATE TABLE "order_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"order_type" text NOT NULL,
	"subtotal_cents" integer NOT NULL,
	"delivery_fee_cents" integer,
	"total_cents" integer NOT NULL,
	"delivery_zone_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_revisions_tenant_order_revision_uq" UNIQUE("tenant_id","order_id","revision"),
	CONSTRAINT "order_revisions_order_type_ck" CHECK (order_type in ('delivery', 'pickup', 'takeaway')),
	CONSTRAINT "order_revisions_subtotal_cents_ck" CHECK (subtotal_cents >= 0),
	CONSTRAINT "order_revisions_total_cents_ck" CHECK (total_cents >= 0),
	CONSTRAINT "order_revisions_delivery_fee_cents_ck" CHECK (delivery_fee_cents >= 0),
	CONSTRAINT "order_revisions_revision_ck" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "order_revisions" ADD CONSTRAINT "order_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_revisions" ADD CONSTRAINT "order_revisions_tenant_id_order_id_orders_tenant_id_id_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (AP-023, Plan B3; ADR 0022): Row-Level-Security, Policy und
-- exakte Rechte in DERSELBEN Migration wie die neuen Objekte. current_setting
-- ('app.tenant_id') OHNE missing_ok; FORCE gilt auch fuer den Eigentuemer. Keine
-- DEFAULT PRIVILEGES — jede Tabelle/Spalte bekommt ihre Rechte hier einzeln.
--
--   order_revisions: Kopf-Stand je Fassung (ADR 0022 Punkt 7), append-only wie
--     order_items — `fluvo_app` nur SELECT/INSERT (kein UPDATE/DELETE: eine
--     Fassung wird angefuegt, nie geaendert). RLS ENABLE+FORCE+Policy wie bei
--     jeder Tenant-Tabelle.
--   orders: ERWEITERTER spaltenbeschraenkter Grant (ADR 0022 Punkt 2). `orders`
--     ist die materialisierte Projektion der gueltigen Fassung — neben `status`
--     (0005) duerfen ab hier `current_revision`, `order_type`, `subtotal_cents`,
--     `total_cents`, `delivery_fee_cents`, `delivery_zone_id` geaendert werden.
--     NIE pauschales UPDATE: die echten Belegspalten (order_number, business_date,
--     created_at, channel, idempotency_key, is_test, id, tenant_id) bleiben
--     unveraenderlich. DELETE bleibt verboten.
--   order_customer_details: Klasse-a-Felder der Aenderung (ADR 0022 Punkt 4) —
--     neben `end_reason_note` (0005) duerfen `note` und die `delivery_*`-Felder
--     geaendert werden (DSGVO-loeschbar, kein Beleg). `contact_name`/
--     `contact_phone` bleiben unveraenderlich.
--
-- WARUM NOT VALID an den order_revisions-Fremdschluesseln: `tenants` und `orders`
-- tragen FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT loest einen
-- Validierungs-Scan aus, der die referenzierte Tabelle ohne gesetztes
-- app.tenant_id joint und mit 42704 scheitert. NOT VALID ueberspringt den Scan
-- der (leeren) neuen Tabelle; der FK wird bei jedem kuenftigen INSERT voll
-- erzwungen (Muster 0002/0003/0005).
-- ============================================================================

ALTER TABLE "order_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_revisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_revisions"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT ON "order_revisions" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("current_revision", "order_type", "subtotal_cents", "total_cents", "delivery_fee_cents", "delivery_zone_id") ON "orders" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("note", "delivery_street", "delivery_house_number", "delivery_postal_code", "delivery_city_district", "delivery_floor") ON "order_customer_details" TO "fluvo_app";