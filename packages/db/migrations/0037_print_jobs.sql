-- Der Unique-Constraint auf `devices` (Ziel des Drucker-Fremdschluessels) entsteht bewusst ohne CONCURRENTLY,
-- wie in 0029 und 0034: `devices` hat je Restaurant nur wenige Zeilen, die Sperre ist kurz.
ALTER TABLE "devices" ADD CONSTRAINT "devices_tenant_id_id_kind_uq" UNIQUE("tenant_id","id","kind");--> statement-breakpoint
CREATE TABLE "print_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"device_kind" text DEFAULT 'printer' NOT NULL,
	"copy_label" text NOT NULL,
	"bon_type" text NOT NULL,
	"revision" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"triggered_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fetched_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "print_jobs_tenant_idempotency_uq" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "print_jobs_device_kind_ck" CHECK (device_kind = 'printer'),
	CONSTRAINT "print_jobs_copy_label_ck" CHECK (copy_label in ('station', 'fahrer_kunde', 'single')),
	CONSTRAINT "print_jobs_bon_type_ck" CHECK (bon_type in ('initial', 'changed', 'reprint')),
	CONSTRAINT "print_jobs_triggered_by_ck" CHECK (triggered_by in ('ack', 'timeout', 'manual')),
	CONSTRAINT "print_jobs_status_ck" CHECK (status in ('queued', 'fetched', 'printed', 'failed', 'withdrawn')),
	CONSTRAINT "print_jobs_revision_ck" CHECK (revision > 0),
	CONSTRAINT "print_jobs_idempotency_key_ck" CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{1,200}$')
);
--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_tenant_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_tenant_order_revision_fk" FOREIGN KEY ("tenant_id","order_id","revision") REFERENCES "public"."order_revisions"("tenant_id","order_id","revision") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_tenant_printer_fk" FOREIGN KEY ("tenant_id","device_id","device_kind") REFERENCES "public"."devices"("tenant_id","id","kind") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "print_jobs_open_copy_uq" ON "print_jobs" USING btree ("tenant_id","order_id","copy_label") WHERE status in ('queued', 'fetched');--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Mandantentrennung fuer `print_jobs` (Regel 6), wie Migration 0000. Ohne Tenant scheitert die
-- Abfrage laut (42704). Die Lookup-Modi ohne Tenant (Token-Lookup der Geraete, Migration 0010; Scan des Verteilers,
-- Migration 0035) oeffnen die Tabelle nicht: Ein Drucker liest seine Auftraege erst nach dem Lookup unter
-- `withTenant`. Die Laufzeitrolle legt Auftraege an und liest sie; aendern darf sie nur Zustand, Abhol- und
-- Bestaetigungszeit (wie Migration 0024 spaltenweise), loeschen nie.
--
-- Die vier Fremdschluessel oben sind NOT VALID (wie Migration 0001 und 0032): Ihre Zieltabellen tragen FORCE RLS, und
-- die Pruefung bestehender Zeilen scheiterte ohne Tenant laut. Die Tabelle ist neu und leer; fuer jede neue Zeile
-- gelten die Fremdschluessel voll.
-- ============================================================================

ALTER TABLE "print_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "print_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "print_jobs"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT ON "print_jobs" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("status", "fetched_at", "confirmed_at") ON "print_jobs" TO "fluvo_app";
