CREATE TABLE "offer_combo_component_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"size_id" uuid,
	"role" text NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "offer_combo_component_items_role_ck" CHECK (role in ('include', 'exclude'))
);
--> statement-breakpoint
CREATE TABLE "offer_combo_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"offer_id" uuid NOT NULL,
	"offer_kind" text DEFAULT 'combo' NOT NULL,
	"sort_order" integer NOT NULL,
	"quantity" integer NOT NULL,
	"included_topping_count" integer DEFAULT 0 NOT NULL,
	"category_id" uuid,
	"size_id" uuid,
	"archived_at" timestamp with time zone,
	CONSTRAINT "offer_combo_components_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "offer_combo_components_offer_kind_ck" CHECK (offer_kind = 'combo'),
	CONSTRAINT "offer_combo_components_sort_order_ck" CHECK (sort_order >= 0),
	CONSTRAINT "offer_combo_components_quantity_ck" CHECK (quantity >= 1),
	CONSTRAINT "offer_combo_components_included_topping_count_ck" CHECK (included_topping_count >= 0),
	CONSTRAINT "offer_combo_components_size_needs_category_ck" CHECK (size_id is null or category_id is not null)
);
--> statement-breakpoint
CREATE TABLE "offer_combo_included_toppings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "offer_combo_included_toppings_name_ck" CHECK (name <> ''
        and name !~ '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
        and name !~ '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$'
        and name is nfc normalized
        and name = lower(name collate "und-x-icu"))
);
--> statement-breakpoint
ALTER TABLE "offers" DROP CONSTRAINT "offers_kind_ck";--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_tenant_id_id_kind_uq" UNIQUE("tenant_id","id","kind");--> statement-breakpoint
ALTER TABLE "offer_combo_component_items" ADD CONSTRAINT "offer_combo_component_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_component_items" ADD CONSTRAINT "offer_combo_component_items_tenant_component_fk" FOREIGN KEY ("tenant_id","component_id") REFERENCES "public"."offer_combo_components"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_component_items" ADD CONSTRAINT "offer_combo_component_items_tenant_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_component_items" ADD CONSTRAINT "offer_combo_component_items_tenant_size_fk" FOREIGN KEY ("tenant_id","size_id") REFERENCES "public"."menu_category_sizes"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_components" ADD CONSTRAINT "offer_combo_components_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_components" ADD CONSTRAINT "offer_combo_components_tenant_offer_fk" FOREIGN KEY ("tenant_id","offer_id","offer_kind") REFERENCES "public"."offers"("tenant_id","id","kind") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_components" ADD CONSTRAINT "offer_combo_components_tenant_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."menu_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_components" ADD CONSTRAINT "offer_combo_components_tenant_size_fk" FOREIGN KEY ("tenant_id","size_id") REFERENCES "public"."menu_category_sizes"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_included_toppings" ADD CONSTRAINT "offer_combo_included_toppings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_combo_included_toppings" ADD CONSTRAINT "offer_combo_included_toppings_tenant_component_fk" FOREIGN KEY ("tenant_id","component_id") REFERENCES "public"."offer_combo_components"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "offer_combo_component_items_tenant_component_idx" ON "offer_combo_component_items" USING btree ("tenant_id","component_id") WHERE "offer_combo_component_items"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_combo_component_items_tenant_component_item_size_uq" ON "offer_combo_component_items" USING btree ("tenant_id","component_id","item_id","size_id") WHERE "offer_combo_component_items"."archived_at" is null and "offer_combo_component_items"."size_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_combo_component_items_tenant_component_item_any_size_uq" ON "offer_combo_component_items" USING btree ("tenant_id","component_id","item_id") WHERE "offer_combo_component_items"."archived_at" is null and "offer_combo_component_items"."size_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_combo_components_tenant_offer_sort_uq" ON "offer_combo_components" USING btree ("tenant_id","offer_id","sort_order") WHERE "offer_combo_components"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_combo_included_toppings_tenant_component_name_uq" ON "offer_combo_included_toppings" USING btree ("tenant_id","component_id","name") WHERE "offer_combo_included_toppings"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_combo_selection_ck" CHECK (kind <> 'combo' or (category_id is null and size_id is null));--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_kind_ck" CHECK (kind in ('daily_price', 'combo'));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0065, Nachtrag 2026-11-19): Kombi-Angebote als Stammdaten je Restaurant.
--
-- Eine Kombi ist eine Zeile von `offers` mit `kind = 'combo'`. Ihr Kombipreis steht in `price_cents`: dieselbe
-- Bedeutung "Preis des Angebots" wie beim Tagespreis, mit demselben CHECK, denselben Rechten und demselben Pflegeweg;
-- eine eigene Spalte liesse je Zeile eine der beiden leer. Die Kombi waehlt je Bestandteil aus, darum traegt sie weder
-- `category_id` noch `size_id` (`offers_combo_selection_ck`). Die Regeln des Tagespreises bleiben unveraendert. Die
-- neuen CHECKs an `offers` stehen ohne NOT VALID: Alle bestehenden Angebote sind Tagespreise und erfuellen sie, und ein
-- CHECK liest keine andere Tabelle, laeuft also nicht an RLS auf (wie Migration 0044).
--
-- Ein Bestandteil haengt ueber `(tenant_id, offer_id, offer_kind)` an `offers (tenant_id, id, kind)`; `offer_kind` ist
-- immer `combo`. So haengt er nie an einem Tagespreis, und weil die Laufzeitrolle `offers.kind` nicht aendern darf
-- (Migration 0043), wird aus einer Kombi mit Bestandteilen nie ein Tagespreis.
--
-- Inklusive Belaege stehen in der normalisierten Form, in der die Rechnung Namen vergleicht (`normalizeToppingName` in
-- `@fluvo/schemas`: zugeschnitten, NFC, klein). Darum prueft der eindeutige Index die Spalte selbst und nicht
-- `lower(name)`: `lower()` haengt von der Sortierung der Datenbank ab und schreibt manches anders klein als
-- JavaScript, der Index saehe dann zwei Namen als verschieden an, die die Rechnung als gleich ansieht, oder umgekehrt.
-- Der CHECK haelt fest, dass nur die normalisierte Form ankommt; klein prueft er nach ICU ohne Sprache
-- (`und-x-icu`), das wie JavaScript die volle Unicode-Abbildung nimmt.
--
-- Mandantentrennung wie bei den Angeboten (Migration 0041): RLS mit FORCE, Policy auf `app.tenant_id`. Die
-- Fremdschluessel oben sind NOT VALID wie in 0041 und 0044: Ihre Zieltabellen tragen FORCE RLS, die Pruefung
-- bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabellen sind neu und leer; fuer jede neue Zeile gelten
-- sie voll.
--
-- Rechte wie bei den Gerichten eines Tagespreises (`offer_items`, Migration 0043): Die Laufzeitrolle liest, legt an
-- und archiviert (`archived_at`); jede andere Spalte bleibt, wie sie angelegt wurde, geloescht wird nie. Wer einen
-- Bestandteil, ein Gericht oder einen Belag aendert, archiviert und legt neu an. Fuer die Kombi selbst gelten die Rechte
-- an `offers` aus Migration 0043 und 0044. Die Sicherungsrolle liest ueber `pg_read_all_data` und braucht kein eigenes
-- Recht.
-- ============================================================================
ALTER TABLE "offer_combo_components" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "offer_combo_components" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "offer_combo_components"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
ALTER TABLE "offer_combo_component_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "offer_combo_component_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "offer_combo_component_items"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
ALTER TABLE "offer_combo_included_toppings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "offer_combo_included_toppings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "offer_combo_included_toppings"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "offer_combo_components" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "offer_combo_components" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "offer_combo_component_items" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "offer_combo_component_items" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "offer_combo_included_toppings" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "offer_combo_included_toppings" TO "fluvo_app";
