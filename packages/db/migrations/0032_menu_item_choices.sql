CREATE TABLE "menu_item_choice_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "menu_item_choice_groups_tenant_item_id_uq" UNIQUE("tenant_id","item_id","id")
);
--> statement-breakpoint
CREATE TABLE "menu_item_choices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"surcharge_cents" integer DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "menu_item_choices_surcharge_cents_ck" CHECK (surcharge_cents >= 0)
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "choices_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_item_choice_groups" ADD CONSTRAINT "menu_item_choice_groups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_item_choice_groups" ADD CONSTRAINT "menu_item_choice_groups_tenant_id_item_id_menu_items_tenant_id_id_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_item_choices" ADD CONSTRAINT "menu_item_choices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_item_choices" ADD CONSTRAINT "menu_item_choices_tenant_id_item_id_group_id_menu_item_choice_groups_tenant_id_item_id_id_fk" FOREIGN KEY ("tenant_id","item_id","group_id") REFERENCES "public"."menu_item_choice_groups"("tenant_id","item_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_item_choice_groups_tenant_item_name_uq" ON "menu_item_choice_groups" USING btree ("tenant_id","item_id",lower("name")) WHERE "menu_item_choice_groups"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "menu_item_choices_tenant_item_idx" ON "menu_item_choices" USING btree ("tenant_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "menu_item_choices_tenant_group_name_uq" ON "menu_item_choices" USING btree ("tenant_id","group_id",lower("name")) WHERE "menu_item_choices"."archived_at" is null;--> statement-breakpoint
-- ============================================================================
-- Pflicht-Auswahl am Gericht (ADR 0055). Mandantentrennung wie jede Karten-Tabelle: RLS mit FORCE, Policy auf
-- `app.tenant_id`. Die Fremdschluessel auf Tabellen mit FORCE ROW LEVEL SECURITY (tenants, menu_items) stehen
-- NOT VALID wie seit 0001: Die Validierung liefe ohne Tenant-Kontext an der Policy auf; erzwungen werden sie bei jedem
-- kuenftigen INSERT/UPDATE voll. Der dreispaltige Fremdschluessel der Option auf ihre Gruppe ist geprueft (beide
-- Tabellen sind neu und leer): Eine Option gehoert immer zu einer Gruppe desselben Gerichts.
-- `order_items.choices_snapshot` friert die Wahl einer Position ein ({group, name, surcharge_cents}); alte Positionen
-- haben keine Wahl ('[]').
-- ============================================================================
ALTER TABLE "menu_item_choice_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_item_choice_groups" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_item_choice_groups"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
ALTER TABLE "menu_item_choices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_item_choices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_item_choices"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

-- Rechte: lesen und anlegen; geaendert werden nur Archiv und (bei der Option) der Aufpreis. Geloescht wird nie.
GRANT SELECT, INSERT ON "menu_item_choice_groups" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "menu_item_choice_groups" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "menu_item_choices" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at", "surcharge_cents") ON "menu_item_choices" TO "fluvo_app";
