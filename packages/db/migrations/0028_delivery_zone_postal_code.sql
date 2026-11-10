ALTER TABLE "delivery_zones" ADD COLUMN "postal_code" text;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0053): Eine Lieferzone ist ein benannter Ortsteil mit genau einer PLZ. Die PLZ steht jetzt
-- an der Zone; die Ortsliste `delivery_zone_areas` wird stillgelegt (geloescht wird sie spaeter mit eigener
-- Migration, die Zeilen bleiben bis dahin als Beleg).
--
-- Uebernahme, konservativ: Eine nicht archivierte Zone uebernimmt die PLZ ihres einzigen nicht archivierten Ortes nur,
-- wenn der Ort keinen Ortsteil hat (NULL oder nur Leerraum). Jeder Ortsteil — auch einer gleich dem Zonennamen — hiesse,
-- dass die Zone bisher nur einen Teil der PLZ abdeckte; als einzige Zone ihrer PLZ gaelte sie danach fuer die ganze PLZ.
-- Die PLZ kommt ohne Rand-Leerraum (jeder Art) und nur, wenn sie die Pruefung der Spalte erfuellt. Sonst bleibt die Zone
-- ohne PLZ (NULL): Der Leseweg meldet das als Pflege-Hinweis `postal_code_missing` (ADR 0041), die Zone wird nicht
-- angeboten, bis der Inhaber die PLZ eintraegt. So wird kein Liefergebiet still vergroessert. Nichts wird geraten.
--
-- Doppelte Namen: Der Unique-Index unten verlangt eindeutige Namen unter den aktiven Zonen eines Restaurants. Gibt es
-- schon doppelte, bricht die Migration mit einer Meldung ab (nur Anzahl und Tenant-IDs, keine Namen); umbenannt wird
-- nicht automatisch.
--
-- Beide Tabellen haben FORCE ROW LEVEL SECURITY; ohne Tenant-Kontext scheitert jede Abfrage an der Policy. Fuer die
-- Uebernahme und die Pruefung ueber alle Tenants hebt der Eigentuemer FORCE kurz auf und setzt es sofort wieder; die
-- Migration laeuft in einer Transaktion, ein Fehler rollt alles zurueck (Test: delivery-zone-migration.db.test.ts).
-- ============================================================================

ALTER TABLE "delivery_zones" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_zone_areas" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "delivery_zones" AS z
   SET "postal_code" = one."postal_code"
  FROM (
        SELECT "tenant_id", "zone_id",
               min(regexp_replace("postal_code", '^[\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g')) AS "postal_code",
               bool_and(regexp_replace(coalesce("district", ''), '[\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]', '', 'g') = '') AS "without_district"
          FROM "delivery_zone_areas"
         WHERE "archived_at" IS NULL
         GROUP BY "tenant_id", "zone_id"
        HAVING count(*) = 1
       ) AS one
 WHERE z."tenant_id" = one."tenant_id"
   AND z."id" = one."zone_id"
   AND z."archived_at" IS NULL
   AND one."without_district"
   AND one."postal_code" ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]'
   AND length(one."postal_code") <= 20;--> statement-breakpoint
DO $$
DECLARE
  duplicates integer;
  tenant_ids text;
BEGIN
  SELECT count(*), string_agg(DISTINCT d."tenant_id"::text, ', ')
    INTO duplicates, tenant_ids
    FROM (
          SELECT "tenant_id"
            FROM "delivery_zones"
           WHERE "archived_at" IS NULL
           GROUP BY "tenant_id", lower(trim("name"))
          HAVING count(*) > 1
         ) AS d;
  IF duplicates > 0 THEN
    RAISE EXCEPTION 'Migration 0028: % doppelte Zonennamen unter aktiven Lieferzonen (Tenants: %). Vorher umbenennen.',
      duplicates, tenant_ids;
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "delivery_zones" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_zone_areas" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Die Annahme waehlt die Zone beim Namen: Er ist im Restaurant eindeutig, verglichen ohne Rand-Leerraum und ohne
-- Gross/klein, nur unter den nicht archivierten Zonen (eine entfernte Zone gibt ihren Namen frei). Zweites Netz
-- hinter der Pruefung im Kern (`name_taken`), die zusaetzlich NFC und deutsche Kleinschreibung vergleicht.
CREATE UNIQUE INDEX "delivery_zones_tenant_name_uq" ON "delivery_zones" USING btree ("tenant_id",lower(trim("name"))) WHERE "delivery_zones"."archived_at" is null;--> statement-breakpoint
-- Dieselbe Form wie das Schema der Zone: mindestens ein Zeichen, das kein Leerraum ist (auch kein geschuetztes oder
-- typografisches Leerzeichen, die `\s` nicht erfasst), hoechstens 20 Zeichen.
ALTER TABLE "delivery_zones" ADD CONSTRAINT "delivery_zones_postal_code_ck" CHECK (postal_code is null or (postal_code ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and length(postal_code) <= 20));--> statement-breakpoint

-- Die PLZ einer Zone darf der Inhaber aendern (mit Ereignis `delivery_zone.updated`); INSERT hat fluvo_app schon
-- (Migration 0024). Auf die stillgelegte Ortsliste hat fluvo_app kein Recht mehr: kein Leseweg, kein Schreibweg.
GRANT UPDATE ("postal_code") ON "delivery_zones" TO "fluvo_app";--> statement-breakpoint
REVOKE ALL ON "delivery_zone_areas" FROM "fluvo_app";
