-- Waehrend der Uebernahme liest und schreibt niemand Gerichte oder Preise (die Transaktion haelt die Sperre bis zum Ende).
LOCK TABLE "menu_items", "menu_item_variants" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
CREATE TABLE "menu_category_sizes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "menu_category_sizes_tenant_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "menu_item_variants" ALTER COLUMN "name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD COLUMN "size_id" uuid;--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "menu_category_sizes" ADD CONSTRAINT "menu_category_sizes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "menu_category_sizes" ADD CONSTRAINT "menu_category_sizes_tenant_id_category_id_menu_categories_tenant_id_id_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."menu_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "menu_category_sizes_tenant_category_idx" ON "menu_category_sizes" USING btree ("tenant_id","category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "menu_category_sizes_tenant_category_name_uq" ON "menu_category_sizes" USING btree ("tenant_id","category_id",lower("name")) WHERE "menu_category_sizes"."archived_at" is null;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0054): Groessen gehoeren der Kategorie, der Preis bleibt am Gericht.
--
-- Mandantentrennung wie bei jeder Karten-Tabelle: RLS mit FORCE, Policy auf `app.tenant_id`. Die Fremdschluessel der
-- neuen Tabelle auf Tabellen mit FORCE ROW LEVEL SECURITY stehen NOT VALID (wie seit 0001): Die Validierung liefe ohne
-- Tenant-Kontext an der Policy auf; erzwungen werden sie bei jedem kuenftigen INSERT/UPDATE voll. Der Fremdschluessel
-- der Variante auf die Groesse entsteht unten, solange FORCE aufgehoben ist, und ist damit geprueft. Dass eine Groesse
-- zur Kategorie des Gerichts gehoert, prueft der Kern (ADR 0054).
-- ============================================================================

ALTER TABLE "menu_category_sizes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_category_sizes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "menu_category_sizes"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

-- ============================================================================
-- Uebernahme des Bestands, konservativ und in einer Transaktion (Test: menu-category-sizes-migration.db.test.ts):
--  - Ein Gericht mit genau einer Variante „Standard" behaelt seinen Einheitspreis (`size_id` NULL, Name bleibt).
--  - Sonst werden die Groessennamen je Kategorie zusammengefuehrt, wenn sie getrimmt genau gleich sind; die
--    Kategorie-Groesse bekommt den getrimmten Namen, die Variante die `size_id`, ihr Name wird geleert. Das gilt auch
--    fuer von der Karte genommene Gerichte. Reihenfolge der Groessen: kleinste `sort_order`, dann Name.
--  - Geraten wird nicht: Namen einer Kategorie, die sich nur in Gross/klein unterscheiden, zwei gleichnamige Groessen
--    an einem Gericht, ein Einheitspreis neben Groessen am selben Gericht, ein Name, der nur fast „Standard" ist, und
--    mehr als 20 Groessen in einer Kategorie brechen die Migration mit Meldung ab (nur Anzahl und Tenant-IDs, keine
--    Namen).
-- Varianten-IDs bleiben, damit Aufpreise der Extras (`menu_option_variant_prices`) und Bestellungen gueltig bleiben.
-- Fuer die Uebernahme ueber alle Tenants hebt der Eigentuemer FORCE kurz auf und setzt es sofort wieder.
-- ============================================================================

ALTER TABLE "menu_items" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_item_variants" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_category_sizes" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE
  found integer;
  tenant_ids text;
BEGIN
  -- Fast „Standard": Einheitspreis oder Groesse? Nicht geraten.
  SELECT count(*), string_agg(DISTINCT "tenant_id"::text, ', ')
    INTO found, tenant_ids
    FROM "menu_item_variants"
   WHERE lower(trim("name")) = 'standard' AND "name" <> 'Standard';
  IF found > 0 THEN
    RAISE EXCEPTION 'Migration 0031: % Groessen heissen fast „Standard" (Tenants: %). Vorher klaeren: Einheitspreis oder Groesse.',
      found, tenant_ids;
  END IF;

  -- Einheitspreis neben Groessen am selben Gericht.
  SELECT count(*), string_agg(DISTINCT m."tenant_id"::text, ', ')
    INTO found, tenant_ids
    FROM (
          SELECT "tenant_id"
            FROM "menu_item_variants"
           GROUP BY "tenant_id", "item_id"
          HAVING count(*) > 1 AND bool_or(trim("name") = 'Standard')
         ) AS m;
  IF found > 0 THEN
    RAISE EXCEPTION 'Migration 0031: % Gerichte mit Einheitspreis und Groessen zugleich (Tenants: %). Vorher bereinigen.',
      found, tenant_ids;
  END IF;

  -- Gleichnamige Groessen am selben Gericht.
  SELECT count(*), string_agg(DISTINCT d."tenant_id"::text, ', ')
    INTO found, tenant_ids
    FROM (
          SELECT "tenant_id"
            FROM "menu_item_variants"
           GROUP BY "tenant_id", "item_id", trim("name")
          HAVING count(*) > 1
         ) AS d;
  IF found > 0 THEN
    RAISE EXCEPTION 'Migration 0031: % doppelte Groessennamen an einem Gericht (Tenants: %). Vorher bereinigen.',
      found, tenant_ids;
  END IF;

  -- Namen einer Kategorie, die sich nur in Gross/klein unterscheiden.
  SELECT count(*), string_agg(DISTINCT c."tenant_id"::text, ', ')
    INTO found, tenant_ids
    FROM (
          SELECT v."tenant_id"
            FROM "menu_item_variants" v
            JOIN "menu_items" i ON i."id" = v."item_id" AND i."tenant_id" = v."tenant_id"
           WHERE trim(v."name") <> 'Standard'
           GROUP BY v."tenant_id", i."category_id", lower(trim(v."name"))
          HAVING count(DISTINCT trim(v."name")) > 1
         ) AS c;
  IF found > 0 THEN
    RAISE EXCEPTION 'Migration 0031: % Groessennamen einer Kategorie unterscheiden sich nur in Gross/klein (Tenants: %). Vorher vereinheitlichen.',
      found, tenant_ids;
  END IF;

  -- Mehr Groessen in einer Kategorie, als die Pflege zulaesst (MAX_CATEGORY_SIZES = 20).
  SELECT count(*), string_agg(DISTINCT k."tenant_id"::text, ', ')
    INTO found, tenant_ids
    FROM (
          SELECT v."tenant_id"
            FROM "menu_item_variants" v
            JOIN "menu_items" i ON i."id" = v."item_id" AND i."tenant_id" = v."tenant_id"
           WHERE trim(v."name") <> 'Standard'
           GROUP BY v."tenant_id", i."category_id"
          HAVING count(DISTINCT trim(v."name")) > 20
         ) AS k;
  IF found > 0 THEN
    RAISE EXCEPTION 'Migration 0031: % Kategorien haetten mehr als 20 Groessen (Tenants: %). Vorher zusammenfassen.',
      found, tenant_ids;
  END IF;
END $$;--> statement-breakpoint
INSERT INTO "menu_category_sizes" ("tenant_id", "category_id", "name", "sort_order")
SELECT g."tenant_id", g."category_id", g."name",
       (row_number() OVER (PARTITION BY g."tenant_id", g."category_id" ORDER BY g."first_sort", g."name") - 1)::integer
  FROM (
        SELECT v."tenant_id", i."category_id", trim(v."name") AS "name", min(v."sort_order") AS "first_sort"
          FROM "menu_item_variants" v
          JOIN "menu_items" i ON i."id" = v."item_id" AND i."tenant_id" = v."tenant_id"
         WHERE trim(v."name") <> 'Standard'
         GROUP BY v."tenant_id", i."category_id", trim(v."name")
       ) AS g;--> statement-breakpoint
UPDATE "menu_item_variants" AS v
   SET "size_id" = s."id", "name" = NULL
  FROM "menu_items" i, "menu_category_sizes" s
 WHERE i."id" = v."item_id" AND i."tenant_id" = v."tenant_id"
   AND s."tenant_id" = v."tenant_id" AND s."category_id" = i."category_id"
   AND s."name" = trim(v."name")
   AND trim(v."name") <> 'Standard';--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_tenant_id_size_id_menu_category_sizes_tenant_id_id_fk" FOREIGN KEY ("tenant_id","size_id") REFERENCES "public"."menu_category_sizes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_item_variants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_category_sizes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE UNIQUE INDEX "menu_item_variants_tenant_item_single_uq" ON "menu_item_variants" USING btree ("tenant_id","item_id") WHERE "menu_item_variants"."size_id" is null;--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_tenant_item_size_uq" UNIQUE("tenant_id","item_id","size_id");--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_size_or_name_ck" CHECK (("menu_item_variants"."size_id" is null) <> ("menu_item_variants"."name" is null));--> statement-breakpoint

-- Rechte: Die Pflege-Seite des Inhabers schreibt als fluvo_app. Eine Groesse aendert nur Name, Reihenfolge und
-- `archived_at`; eine Variante nur Preis und `archived_at` (seit 0001 hatte sie UPDATE auf alle Spalten). Geloescht
-- wird nie.
GRANT SELECT, INSERT ON "menu_category_sizes" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("name", "sort_order", "archived_at") ON "menu_category_sizes" TO "fluvo_app";--> statement-breakpoint
REVOKE UPDATE ON "menu_item_variants" FROM "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("price_cents", "archived_at") ON "menu_item_variants" TO "fluvo_app";
