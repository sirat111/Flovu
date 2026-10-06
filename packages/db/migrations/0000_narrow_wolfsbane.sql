CREATE TABLE "event_dispatch" (
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"dispatched_at" timestamp with time zone,
	CONSTRAINT "event_dispatch_tenant_id_event_id_pk" PRIMARY KEY("tenant_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" bigint,
	"order_id" uuid,
	"type" text NOT NULL,
	"payload" jsonb,
	"actor" text NOT NULL,
	"idempotency_key" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_events_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "order_events_seq_order_ck" CHECK ((order_id is null) = (seq is null))
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"timezone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_dispatch" ADD CONSTRAINT "event_dispatch_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_dispatch" ADD CONSTRAINT "event_dispatch_tenant_event_fk" FOREIGN KEY ("tenant_id","event_id") REFERENCES "public"."order_events"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_events_tenant_order_seq_uq" ON "order_events" USING btree ("tenant_id","order_id","seq") WHERE order_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "order_events_tenant_idempotency_uq" ON "order_events" USING btree ("tenant_id","idempotency_key") WHERE idempotency_key is not null;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergänzt (AP-017, architect-Entscheidung 2): Row-Level-Security,
-- Policies und exakte Rechte in DERSELBEN Migration wie die Tabellen.
-- current_setting('app.tenant_id') OHNE missing_ok: fehlt der Tenant, schlägt die
-- Abfrage fehl (statt alles/nichts zu liefern). FORCE gilt auch für den Eigentümer.
-- Keine DEFAULT PRIVILEGES — jede Tabelle bekommt ihre Rechte hier einzeln und exakt.
-- Die Laufzeitrolle ist fest fluvo_app (docker/postgres/init, Skill fluvo-multi-tenant).
-- ============================================================================

ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tenants"
	USING (id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "order_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_events"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

ALTER TABLE "event_dispatch" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "event_dispatch" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "event_dispatch"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

-- Exakte Rechte der Laufzeitrolle: tenants nur lesen; order_events anfügen + lesen
-- (append-only, kein UPDATE/DELETE); event_dispatch lesen/anfügen/ändern (Outbox-Zustand).
GRANT SELECT ON "tenants" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "order_events" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "event_dispatch" TO "fluvo_app";