CREATE TABLE "order_combo_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"group_no" integer NOT NULL,
	"offer_id" uuid NOT NULL,
	"offer_kind" text DEFAULT 'combo' NOT NULL,
	"offer_name_snapshot" text NOT NULL,
	"combo_price_cents" integer NOT NULL,
	"list_price_sum_cents" integer NOT NULL,
	CONSTRAINT "order_combo_groups_tenant_order_revision_group_uq" UNIQUE("tenant_id","order_id","revision","group_no"),
	CONSTRAINT "order_combo_groups_offer_kind_ck" CHECK (offer_kind = 'combo'),
	CONSTRAINT "order_combo_groups_revision_ck" CHECK (revision > 0),
	CONSTRAINT "order_combo_groups_group_no_ck" CHECK (group_no > 0),
	CONSTRAINT "order_combo_groups_offer_name_ck" CHECK (btrim(offer_name_snapshot) <> ''),
	CONSTRAINT "order_combo_groups_combo_price_cents_ck" CHECK (combo_price_cents > 0),
	CONSTRAINT "order_combo_groups_combo_below_list_ck" CHECK (combo_price_cents < list_price_sum_cents)
);
--> statement-breakpoint
ALTER TABLE "order_combo_groups"
	ADD CONSTRAINT "order_combo_groups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID,
	ADD CONSTRAINT "order_combo_groups_tenant_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID,
	ADD CONSTRAINT "order_combo_groups_tenant_offer_fk" FOREIGN KEY ("tenant_id","offer_id","offer_kind") REFERENCES "public"."offers"("tenant_id","id","kind") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_items"
	DROP CONSTRAINT "order_items_offer_snapshot_ck",
	DROP CONSTRAINT "order_items_offer_price_ck",
	DROP CONSTRAINT "order_items_tenant_offer_fk",
	ADD COLUMN "offer_kind" text DEFAULT 'daily_price' NOT NULL,
	ADD COLUMN "combo_group_no" integer,
	ADD CONSTRAINT "order_items_tenant_combo_group_fk" FOREIGN KEY ("tenant_id","order_id","revision","combo_group_no") REFERENCES "public"."order_combo_groups"("tenant_id","order_id","revision","group_no") ON DELETE no action ON UPDATE no action NOT VALID,
	ADD CONSTRAINT "order_items_tenant_offer_fk" FOREIGN KEY ("tenant_id","offer_id","offer_kind") REFERENCES "public"."offers"("tenant_id","id","kind") ON DELETE no action ON UPDATE no action NOT VALID,
	ADD CONSTRAINT "order_items_offer_kind_ck" CHECK (offer_kind = 'daily_price'),
	ADD CONSTRAINT "order_items_combo_quantity_ck" CHECK (combo_group_no is null or quantity = 1),
	ADD CONSTRAINT "order_items_combo_snapshot_ck" CHECK (combo_group_no is null
        or (offer_id is null and offer_name_snapshot is null and list_price_cents is not null)),
	ADD CONSTRAINT "order_items_combo_price_ck" CHECK (combo_group_no is null or unit_price_cents <= list_price_cents),
	ADD CONSTRAINT "order_items_offer_snapshot_ck" CHECK (combo_group_no is not null
        or ((offer_id is null) = (offer_name_snapshot is null)
          and (offer_id is null) = (list_price_cents is null))),
	ADD CONSTRAINT "order_items_offer_price_ck" CHECK (combo_group_no is not null or list_price_cents is null or unit_price_cents < list_price_cents);--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0065, Nachtrag 2026-11-19, Abschnitt „Beleg"): Kombi-Gruppe je Fassung.
--
-- Eine Gruppe haelt Angebots-ID, eingefrorenen Namen, Kombipreis und die Summe der Kartenpreise ihrer Zeilen. Ihre
-- Zeilen sind gewoehnliche Positionen mit `combo_group_no`: Menge 1, `list_price_cents` = Kartenpreis,
-- `unit_price_cents` = Anteil am Kombipreis, kein `offer_id`/`offer_name_snapshot`. Der Fremdschluessel der Zeile
-- traegt Bestellung und Fassung mit, eine Zeile zeigt also nur auf eine Gruppe derselben Fassung derselben Bestellung
-- desselben Restaurants. Die Gruppe haengt ueber `(tenant_id, offer_id, offer_kind)` an `offers (tenant_id, id, kind)`
-- mit `offer_kind` immer `combo` (wie `offer_combo_components`, Migration 0045), also nie an einem Tagespreis.
-- Umgekehrt traegt eine Zeile ohne Gruppe nie eine Kombi als Angebot: `order_items.offer_kind` ist immer
-- `daily_price`, und `order_items_tenant_offer_fk` aus 0042 ist unter demselben Namen um diese Spalte erweitert. Ohne
-- Angebot (`offer_id` NULL) greift er nicht, also auch nicht an Kombi-Zeilen.
--
-- Die CHECKs des Angebotsstands aus Migration 0042 sind oben ersetzt (0042 bleibt unveraendert): Ohne Gruppe gilt
-- die Regel von 0042 wortgleich (Angebot, Name und Kartenpreis gemeinsam oder keines; Tagespreis streng unter dem
-- Kartenpreis). Mit Gruppe gelten die drei `order_items_combo_*`-Regeln; ein Anteil darf nach Rundung den
-- Kartenpreis erreichen. Die neuen CHECKs pruefen bestehende Zeilen sofort (ohne NOT VALID) wie in 0042: Alle
-- Bestandszeilen tragen keine Gruppe, erfuellten schon die Regel von 0042 und bekommen `offer_kind` aus dem
-- Vorgabewert (ohne Umschreiben der Tabelle); ein CHECK liest keine andere Tabelle und laeuft nicht an RLS auf. Alle
-- Aenderungen an `order_items` stehen in einem einzigen ALTER TABLE: eine Sperre und ein Durchlauf ueber die Zeilen
-- statt eines je CHECK, und Abbau und Aufbau ohne Luecke.
--
-- Dass die Anteile einer Gruppe zusammen genau den Kombipreis ergeben, prueft die Datenbank nicht: Das sichert die eine
-- Verteilfunktion des Kerns, und ein Constraint-Trigger ueber mehrere Zeilen waere der erste Trigger im Schema.
--
-- Die Fremdschluessel oben sind NOT VALID wie in 0013, 0042 und 0045: `order_items` und die Zieltabellen tragen FORCE
-- RLS, die Pruefung bestehender Zeilen liefe ohne Tenant an der Policy auf. `order_combo_groups` ist neu und leer,
-- und keine bestehende Zeile hat eine Gruppe; fuer jede neue Zeile gelten sie voll.
--
-- Mandantentrennung wie bei den Positionen: RLS mit FORCE, Policy auf `app.tenant_id`. Rechte wie `order_items`
-- (Migration 0002): Die Laufzeitrolle liest und legt an, nie UPDATE oder DELETE (Regel 7, ADR 0022 Punkt 1). An
-- `order_items` aendern sich die Rechte nicht: Das INSERT auf Tabellenebene deckt `combo_group_no` und `offer_kind`
-- ab, ein UPDATE gibt es dort nicht. Die Sicherungsrolle liest ueber `pg_read_all_data` und braucht kein eigenes Recht.
-- ============================================================================
ALTER TABLE "order_combo_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_combo_groups" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_combo_groups"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "order_combo_groups" TO "fluvo_app";
