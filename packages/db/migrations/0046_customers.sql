CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"phone_display" text NOT NULL,
	"phone_key" text NOT NULL,
	"name" text,
	"street" text,
	"house_number" text,
	"postal_code" text,
	"city_district" text,
	"floor" text,
	"consent_logged_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_order_at" timestamp with time zone,
	"last_taken_over_at" timestamp with time zone,
	CONSTRAINT "customers_tenant_phone_key_uq" UNIQUE("tenant_id","phone_key"),
	CONSTRAINT "customers_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "customers_phone_key_ck" CHECK (phone_key ~ '^[0-9]{1,20}$')
);
--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "contact_phone_key" text;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD CONSTRAINT "order_customer_details_tenant_customer_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD CONSTRAINT "order_customer_details_contact_phone_key_ck" CHECK (contact_phone_key is null or contact_phone_key ~ '^[0-9]{1,20}$');--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0066): Kundeneintrag bei „Adresse merken? = Ja".
--
-- `customers` ist Klasse a (ADR 0016): eine Adresse je Eintrag als Spalten, ein Eintrag je Rufnummer und
-- Restaurant ueber den Suchschluessel `phone_key` (ADR 0066 Abschnitt 2; der Index mit Personenbezug ist freigegeben). Mandantentrennung
-- wie bei jeder Tenant-Tabelle: RLS mit FORCE, Policy auf `app.tenant_id`; ohne Tenant scheitert die Abfrage laut
-- (42704).
--
-- `order_customer_details` bekommt den Verweis `customer_id` und den Schluessel `contact_phone_key`. Der Verweis ist
-- zusammengesetzt ueber `tenant_id`: Eine Bestellung kann nie auf den Eintrag eines anderen Restaurants zeigen, auch
-- wenn die Pruefung des Fremdschluessels an RLS vorbei laeuft. Beide Fremdschluessel sind NOT VALID wie in 0041/0044:
-- Ihre Zieltabellen tragen FORCE RLS, die Pruefung bestehender Zeilen liefe ohne Tenant an der Policy auf. Bestehende
-- Zeilen haben keinen Verweis; fuer jede neue oder geaenderte Zeile gelten sie voll.
--
-- Altbestand: `contact_phone_key` wird nach derselben Regel wie `phoneKeyOf` in `@fluvo/schemas` nachgezogen
-- (Landesvorwahl 49, weil kein Restaurant ein Land kennt): „(0)" hinter einer Ziffer oder dem Plus faellt weg, dann
-- nur Ziffern; mit Plus bleibt die Folge, fuehrendes 00 faellt weg, eine fuehrende 0 wird zu 49; ohne Ziffer oder
-- mit mehr als 20 Ziffern (`MAX_PHONE_KEY_DIGITS`) leer.
-- Dafuer hebt der Eigentuemer FORCE wie in Migration 0028 kurz auf und setzt es sofort wieder; die Migration laeuft
-- in einer Transaktion (Test: customers-migration.db.test.ts).
--
-- Rechte der Laufzeitrolle: `customers` lesen, anlegen und spaltenweise auffrischen (Anzeige-Rufnummer, Name,
-- Adresse, Einwilligungs- und Bestellzeit). Schluessel, Tenant und Anlage bleiben; die Uebernahme-Zeit kommt mit der
-- Uebernahme, DELETE erst mit dem Loeschweg, jeweils mit eigener Migration. An `order_customer_details` bleibt es bei
-- den Rechten aus 0002/0005/0006: Verweis und Schluessel entstehen mit der Zeile (INSERT), geaendert werden sie nicht.
-- Die Sicherungsrolle liest ueber `pg_read_all_data` und braucht kein eigenes Recht.
-- ============================================================================
ALTER TABLE "order_customer_details" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "order_customer_details" AS d
   SET "contact_phone_key" = CASE WHEN length(k."phone_key") <= 20 THEN k."phone_key" END
  FROM (
        SELECT "order_id", "tenant_id",
               CASE
                 WHEN "contact_phone" ~ '^\s*\+' THEN nullif("digits", '')
                 WHEN "digits" LIKE '00%' THEN nullif(substr("digits", 3), '')
                 WHEN "digits" LIKE '0%' THEN CASE WHEN length("digits") > 1 THEN '49' || substr("digits", 2) END
                 ELSE nullif("digits", '')
               END AS "phone_key"
          FROM (
                SELECT "order_id", "tenant_id", "contact_phone",
                       regexp_replace(
                         regexp_replace("contact_phone", '([0-9+][^0-9]*)\(\s*0\s*\)', '\1', 'g'),
                         '[^0-9]', '', 'g'
                       ) AS "digits"
                  FROM "order_customer_details"
                 WHERE "contact_phone" IS NOT NULL
               ) AS raw
       ) AS k
 WHERE d."order_id" = k."order_id"
   AND d."tenant_id" = k."tenant_id";--> statement-breakpoint
ALTER TABLE "order_customer_details" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "customers"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "customers" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("phone_display", "name", "street", "house_number", "postal_code", "city_district", "floor", "consent_logged_at", "last_order_at") ON "customers" TO "fluvo_app";
