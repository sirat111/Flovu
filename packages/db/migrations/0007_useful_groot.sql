CREATE TABLE "cash_settlement_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"settlement_id" uuid NOT NULL,
	"confirmed_by" uuid NOT NULL,
	"self_confirmed" boolean NOT NULL,
	"closed_with_discrepancy" boolean NOT NULL,
	"discrepancy_reason" text,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_settlement_confirmations_tenant_settlement_uq" UNIQUE("tenant_id","settlement_id")
);
--> statement-breakpoint
CREATE TABLE "cash_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"expected_cash_cents" integer NOT NULL,
	"expected_voucher_cents" integer NOT NULL,
	"voucher_count" integer NOT NULL,
	"reported_cash_cents" integer NOT NULL,
	"comment" text,
	"settled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reported_by" uuid NOT NULL,
	CONSTRAINT "cash_settlements_tenant_shift_uq" UNIQUE("tenant_id","shift_id"),
	CONSTRAINT "cash_settlements_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cash_settlements_expected_cash_cents_ck" CHECK (expected_cash_cents >= 0),
	CONSTRAINT "cash_settlements_expected_voucher_cents_ck" CHECK (expected_voucher_cents >= 0),
	CONSTRAINT "cash_settlements_voucher_count_ck" CHECK (voucher_count >= 0),
	CONSTRAINT "cash_settlements_reported_cash_cents_ck" CHECK (reported_cash_cents >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"collected_by" uuid NOT NULL,
	"cash_cents" integer NOT NULL,
	"voucher_cents" integer NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"collected_late" boolean DEFAULT false NOT NULL,
	CONSTRAINT "order_collections_tenant_order_uq" UNIQUE("tenant_id","order_id"),
	CONSTRAINT "order_collections_cash_cents_ck" CHECK (cash_cents >= 0),
	CONSTRAINT "order_collections_voucher_cents_ck" CHECK (voucher_cents >= 0)
);
--> statement-breakpoint
CREATE TABLE "staff_shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"device_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"status" text DEFAULT 'open' NOT NULL,
	"business_date" date NOT NULL,
	CONSTRAINT "staff_shifts_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "staff_shifts_status_ck" CHECK (status in ('open', 'closed'))
);
--> statement-breakpoint
ALTER TABLE "cash_settlement_confirmations" ADD CONSTRAINT "cash_settlement_confirmations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "cash_settlement_confirmations" ADD CONSTRAINT "cash_settlement_confirmations_tenant_id_settlement_id_cash_settlements_tenant_id_id_fk" FOREIGN KEY ("tenant_id","settlement_id") REFERENCES "public"."cash_settlements"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "cash_settlements" ADD CONSTRAINT "cash_settlements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "cash_settlements" ADD CONSTRAINT "cash_settlements_tenant_id_shift_id_staff_shifts_tenant_id_id_fk" FOREIGN KEY ("tenant_id","shift_id") REFERENCES "public"."staff_shifts"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_collections" ADD CONSTRAINT "order_collections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_collections" ADD CONSTRAINT "order_collections_tenant_id_order_id_orders_tenant_id_id_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_collections" ADD CONSTRAINT "order_collections_tenant_id_shift_id_staff_shifts_tenant_id_id_fk" FOREIGN KEY ("tenant_id","shift_id") REFERENCES "public"."staff_shifts"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "staff_shifts" ADD CONSTRAINT "staff_shifts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "order_collections_tenant_shift_idx" ON "order_collections" USING btree ("tenant_id","shift_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_shifts_tenant_user_open_uq" ON "staff_shifts" USING btree ("tenant_id","user_id") WHERE status = 'open';--> statement-breakpoint
CREATE INDEX "staff_shifts_tenant_business_date_idx" ON "staff_shifts" USING btree ("tenant_id","business_date");--> statement-breakpoint
CREATE INDEX "orders_tenant_business_date_idx" ON "orders" USING btree ("tenant_id","business_date");--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (AP-024, Plan B1/B2/B4/B5; ADR 0023): Row-Level-Security,
-- Policy und exakte Rechte in DERSELBEN Migration wie die neuen Objekte.
-- current_setting('app.tenant_id') OHNE missing_ok; FORCE gilt auch fuer den
-- Eigentuemer. Keine DEFAULT PRIVILEGES — jede Tabelle/Spalte einzeln.
--
--   staff_shifts: Beschaeftigtendaten (Arbeitszeit), NICHT Klasse c und KEINE
--     Kassendaten (§ 26 BDSG / Anwalt A5) — SELECT/INSERT + SPALTENbeschraenktes
--     UPDATE (status, ended_at) (Schicht schliessen). Kein DELETE.
--   order_collections / cash_settlements / cash_settlement_confirmations
--     (append-only Kassendaten, [FEST 7]): NUR SELECT/INSERT — kein UPDATE/DELETE
--     (eine Kassierung/ein Abschluss/eine Bestaetigung wird angefuegt, nie geaendert).
--   business_day_closings: bekommt ZUSAETZLICH INSERT (der Inhaber schreibt den
--     Tagesabschluss, FA-16 Schritt b) — SELECT war seit 0005 da; UPDATE/DELETE
--     bleiben verboten (append-only).
--
-- WARUM NOT VALID an allen Fremdschluesseln oben: tenants/orders/staff_shifts/
-- cash_settlements tragen FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT
-- loest einen Validierungs-Scan aus, der die referenzierte Tabelle ohne gesetztes
-- app.tenant_id joint und mit 42704 scheitert. NOT VALID ueberspringt den Scan
-- der (leeren) neuen Tabelle; der FK wird bei jedem kuenftigen INSERT voll
-- erzwungen (Muster 0002/0003/0005/0006).
-- ============================================================================

ALTER TABLE "staff_shifts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_shifts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff_shifts"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "order_collections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_collections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_collections"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "cash_settlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cash_settlements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cash_settlements"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "cash_settlement_confirmations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cash_settlement_confirmations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cash_settlement_confirmations"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT ON "staff_shifts" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("status", "ended_at") ON "staff_shifts" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "order_collections" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "cash_settlements" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "cash_settlement_confirmations" TO "fluvo_app";--> statement-breakpoint
GRANT INSERT ON "business_day_closings" TO "fluvo_app";