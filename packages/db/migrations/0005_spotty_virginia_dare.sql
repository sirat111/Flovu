CREATE TABLE "business_day_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"closed_by" uuid NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_day_closings_tenant_business_date_uq" UNIQUE("tenant_id","business_date"),
	CONSTRAINT "business_day_closings_tenant_id_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "end_reason_note" text;--> statement-breakpoint
ALTER TABLE "business_day_closings" ADD CONSTRAINT "business_day_closings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_tenant_id_order_id_orders_tenant_id_id_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (AP-022, Plan B3; ADR 0021): Row-Level-Security, Policy und
-- exakte Rechte in DERSELBEN Migration wie die neuen Objekte. current_setting
-- ('app.tenant_id') OHNE missing_ok; FORCE gilt auch fuer den Eigentuemer. Keine
-- DEFAULT PRIVILEGES — jede Tabelle/Spalte bekommt ihre Rechte hier einzeln.
--
--   orders: ist der VERAENDERLICHE Ist-Zustand-Kopf (K5). Die Laufzeitrolle darf
--     ab hier GENAU die Spalte `status` aendern — spaltenbeschraenktes
--     GRANT UPDATE (status). KEIN pauschales UPDATE (sonst waeren order_number,
--     total_cents, business_date, … aenderbar). Kein Uebergangs-Trigger (Regel 9):
--     die Zustandsmaschine entscheidet im Kern. DELETE bleibt verboten.
--   order_customer_details: der Grund-Freitext `end_reason_note` (Klasse a, nur
--     bei Kategorie `sonstiges`) ist die EINZIGE per Laufzeitrolle setzbare
--     Spalte — GRANT UPDATE (end_reason_note). Die uebrigen Klasse-a-Felder
--     bleiben unveraenderlich (Loeschung als ganze Zeile ueber den Betreiber-Pfad).
--   business_day_closings: Tagesabschluss (FA-16 Schritt b). AP-022 LIEST nur →
--     fluvo_app bekommt NUR SELECT; das Schreiben kommt mit der Tagesabschluss-
--     Scheibe. RLS ENABLE+FORCE+Policy wie bei jeder Tenant-Tabelle.
--
-- WARUM NOT VALID am business_day_closings → tenants Fremdschluessel: `tenants`
-- traegt FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT loest einen
-- Validierungs-Scan aus, der `tenants` joint und ohne app.tenant_id mit 42704
-- scheitert. NOT VALID ueberspringt den Scan der (leeren) neuen Tabelle — der FK
-- wird bei jedem kuenftigen INSERT/UPDATE voll erzwungen (Muster 0002/0003).
-- Auch der zusammengesetzte FK order_events → orders ist NOT VALID: `orders`
-- traegt seit 0002 FORCE ROW LEVEL SECURITY, und der Validierungs-Scan joint
-- `orders` mit current_setting('app.tenant_id') → ohne Tenant-Kontext 42704
-- (in 0002 wurden die orders-FKs noch VOR dem ENABLE RLS angelegt). NOT VALID
-- ueberspringt den Scan; der FK wird bei jedem kuenftigen INSERT/UPDATE voll
-- erzwungen (ein Ereignis mit fremder order_id scheitert mit 23503).
-- ============================================================================

ALTER TABLE "business_day_closings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "business_day_closings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "business_day_closings"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT ON "business_day_closings" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("status") ON "orders" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("end_reason_note") ON "order_customer_details" TO "fluvo_app";
